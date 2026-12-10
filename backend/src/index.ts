import express, { Request, Response } from "express";
import dotenv from "dotenv";
import cors from "cors";
import bcrypt from "bcrypt";
import pool from "./lib/db";
import cookieParser from "cookie-parser";
import { randomUUID } from "crypto";
import {
  signupSchema,
  loginSchema,
  createUserProfileSchema,
  uploadAuthSchema,
  profileUploadAuthSchema,
  uploadCompleteSchema,
} from "./lib/schemas";
import { initializeDatabase } from "./lib/db";
import { authenticateToken } from "./middleware/auth";
import { authLimiter } from "./middleware/rateLimiters";
import { generateAccessToken, generateRefreshToken, hashRefreshToken } from "./services/authService";
import { AuthRequest } from "./types/auth";
import { clearRefreshTokenCookie, setRefreshTokenCookie } from "./utils/authCookies";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  buildOriginalKey,
  buildProfileKey,
  isOwnedUploadKey,
  PRESIGNED_URL_EXPIRY_SECONDS,
  s3PublicUrl,
  s3,
  S3_BUCKET,
} from "./lib/s3";
import { summarizeBatchStatus, toPublicPhoto } from "./utils/photo";
import { completePhotoUpload } from "./services/photoUpload";

dotenv.config();

const app = express();

// Parses JSON request bodies into req.body.
// e.g. '{"bio":"hi"}' -> req.body = { bio: "hi" }
app.use(express.json());
// Allows the configured frontend origin (credentials enabled for the refresh-token cookie).
// e.g. request from http://localhost:3000 with cookies -> Access-Control-Allow-Origin + credentials headers
app.use(cors({ origin: process.env.FRONTEND_URL, credentials: true }));
// Parses cookies into req.cookies (used for the refresh token).
// e.g. 'refresh_token=abc123' -> req.cookies.refresh_token === "abc123"
app.use(cookieParser());

// Logs every incoming request with method and URL.
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// In: response + user ({ id, email, slug }).
// Out: access token; side effects are a new refresh token row and its httpOnly cookie.
// e.g. issueSession(res, { id: 12, email: "a@b.com", slug: "alice_x1" })
//      -> "<jwt>" (and a refresh_token cookie is set)
const issueSession = async (
  res: Response,
  user: { id: number; email: string; slug: string }
): Promise<string> => {
  const accessToken = generateAccessToken(user);
  const rawRefreshToken = await generateRefreshToken(user.id);
  setRefreshTokenCookie(res, rawRefreshToken);
  return accessToken;
};

// In: tags as a JSON string, a comma-separated string, or any other value.
// Out: the parsed array when possible, otherwise the value unchanged.
// e.g. '["street","night"]' -> ["street","night"]
//      "street, night"     -> ["street","night"]
//      ["street"]          -> ["street"]
const normalizeTags = (tags: unknown) => {
  if (typeof tags !== "string") return tags;
  try {
    return JSON.parse(tags);
  } catch {
    return tags.split(",").map((t) => t.trim());
  }
};

// In: a client-supplied profilePic key + the authenticated user id.
// Out: true when a pic is set but is not under profiles/{userId}/.
// e.g. ("profiles/12/abc.webp", 12) -> false; ("profiles/13/abc.webp", 12) -> true; (undefined, 12) -> false
const hasInvalidProfilePicKey = (profilePic: string | undefined, userId: number): boolean =>
  !!profilePic && !isOwnedUploadKey(profilePic, userId, "profiles");

// In: socialLinks as a JSON string (legacy/multipart clients) or an object.
// Out: the object, or an empty object when nothing was sent.
// e.g. '{"twitter":"x"}' -> { twitter: "x" }; { twitter: "x" } -> { twitter: "x" }; undefined -> {}
const parseSocialLinks = (socialLinks: unknown) =>
  typeof socialLinks === "string" ? JSON.parse(socialLinks) : socialLinks || {};

// In: object key, content type and exact byte length.
// Out: a presigned single-part PUT URL; the client must send matching
// Content-Type/Content-Length and must not send the app's Authorization header.
// e.g. ("photos/12/u1/original.jpg", "image/jpeg", 2048)
//      -> "https://bucket.s3.us-east-1.amazonaws.com/photos/12/u1/original.jpg?X-Amz-Algorithm=...&X-Amz-Signature=..."
const presignPutObject = (key: string, contentType: string, contentLength: number) =>
  getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, ContentType: contentType, ContentLength: contentLength }),
    { expiresIn: PRESIGNED_URL_EXPIRY_SECONDS }
  );

app.post("/api/auth/signup", authLimiter, async (req: Request, res: Response) => {
  try {
    const signupInfo = signupSchema.safeParse(req.body);
    if (!signupInfo.success) return res.status(400).json({ error: signupInfo.error.issues[0].message });

    const { name, email, password } = signupInfo.data;

    const userCheck = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
    if (userCheck.rows.length > 0) return res.status(400).json({ error: "User already exists" });

    const hashedPassword = await bcrypt.hash(password, 10);
    const slug = `${name.trim().toLowerCase().replace(/\s+/g, "_")}_${Math.random().toString(36).substring(2, 6)}`;

    const result = await pool.query(
      "INSERT INTO users (name, email, password, slug) VALUES ($1, $2, $3, $4) RETURNING id, slug",
      [name, email, hashedPassword, slug]
    );

    const newUser = result.rows[0];
    const accessToken = await issueSession(res, { id: newUser.id, email, slug: newUser.slug });

    res.status(201).json({ message: "Signup successful", token: accessToken, slug: newUser.slug, hasProfile: false });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/auth/login", authLimiter, async (req: Request, res: Response) => {
  try {
    const loginInfo = loginSchema.safeParse(req.body);
    if (!loginInfo.success) return res.status(400).json({ error: loginInfo.error.issues[0].message });

    const { email, password } = loginInfo.data;
    const result = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (result.rows.length === 0) return res.status(401).json({ error: "Invalid email or password" });

    const user = result.rows[0];
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) return res.status(401).json({ error: "Invalid email or password" });

    const accessToken = await issueSession(res, { id: user.id, email, slug: user.slug });

    res.json({ message: "Login successful", token: accessToken, slug: user.slug, hasProfile: !!user.bio });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/auth/refresh", async (req: Request, res: Response) => {
  try {
    const rawRefreshToken = req.cookies.refresh_token;
    if (!rawRefreshToken) return res.status(401).json({ error: "No refresh token provided" });

    const hashedToken = hashRefreshToken(rawRefreshToken);
    const result = await pool.query(
      "SELECT id, user_id, is_revoked, expires_at FROM refresh_tokens WHERE hashed_token = $1",
      [hashedToken]
    );

    if (result.rows.length === 0) {
      clearRefreshTokenCookie(res);
      return res.status(403).json({ error: "Invalid refresh token" });
    }

    const tokenData = result.rows[0];

    if (tokenData.is_revoked) {
      await pool.query("DELETE FROM refresh_tokens WHERE user_id = $1", [tokenData.user_id]);
      clearRefreshTokenCookie(res);
      return res.status(403).json({ error: "Token reuse detected. All sessions revoked." });
    }

    if (new Date() > new Date(tokenData.expires_at)) {
      await pool.query("DELETE FROM refresh_tokens WHERE id = $1", [tokenData.id]);
      clearRefreshTokenCookie(res);
      return res.status(403).json({ error: "Refresh token expired" });
    }

    await pool.query("UPDATE refresh_tokens SET is_revoked = true WHERE id = $1", [tokenData.id]);

    const userResult = await pool.query("SELECT email, slug FROM users WHERE id = $1", [tokenData.user_id]);
    const user = userResult.rows[0];

    const newAccessToken = await issueSession(res, { id: tokenData.user_id, email: user.email, slug: user.slug });

    res.json({ token: newAccessToken });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not refresh token" });
  }
});

app.post("/api/auth/logout", async (req: Request, res: Response) => {
  try {
    const rawToken = req.cookies.refresh_token;
    if (rawToken) {
      const hashedToken = hashRefreshToken(rawToken);
      await pool.query("DELETE FROM refresh_tokens WHERE hashed_token = $1", [hashedToken]);
    }
  } catch (error) {
    console.error(error);
  }

  clearRefreshTokenCookie(res);
  res.json({ message: "Logout successful" });
});

app.get("/api/getProfile/:slug", async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const result = await pool.query(
      "SELECT name, email, bio, profile_pic as \"profilePic\", location, birth_date as \"birthDate\", tags, slug, twitter, instagram, linkedin FROM users WHERE LOWER(slug) = LOWER($1)",
      [slug]
    );

    if (result.rows.length === 0) return res.status(404).json({ error: "Profile not found" });

    const profile = result.rows[0];
    res.json({ profile: { ...profile, profilePic: profile.profilePic ? s3PublicUrl(profile.profilePic) : null } });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch profile" });
  }
});

app.get("/api/getSlug", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const result = await pool.query("SELECT bio, slug FROM users WHERE id = $1", [req.user?.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: "User not found" });

    res.json({
      authenticated: true,
      hasProfile: !!result.rows[0]?.bio,
      slug: result.rows[0].slug
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch session status" });
  }
});

app.post("/api/createProfile", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    req.body.tags = normalizeTags(req.body.tags);

    const profileInfo = createUserProfileSchema.safeParse(req.body);
    if (!profileInfo.success) return res.status(400).json({ error: profileInfo.error.issues[0].message });

    const { bio, location, birthDate, tags, twitter, instagram, linkedin } = profileInfo.data;
    let { profilePic } = req.body;

    if (hasInvalidProfilePicKey(profilePic, req.user!.id)) {
      return res.status(400).json({ error: "Invalid profile picture key" });
    }

    await pool.query(
      "UPDATE users SET bio = $1, location = $2, birth_date = $3, tags = $4::jsonb, twitter = $5, instagram = $6, linkedin = $7, profile_pic = $8 WHERE id = $9",
      [bio || null, location || null, birthDate || null, JSON.stringify(tags || []), twitter || null, instagram || null, linkedin || null, profilePic || null, req.user?.id]
    );

    res.json({ message: "Profile created successfully", slug: req.user?.slug });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.put("/api/updateProfile", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { bio, location, birthDate, socialLinks } = req.body;
    let { profilePic } = req.body;

    if (hasInvalidProfilePicKey(profilePic, req.user!.id)) {
      return res.status(400).json({ error: "Invalid profile picture key" });
    }

    const { twitter, instagram, linkedin } = parseSocialLinks(socialLinks);

    const result = await pool.query(
      `UPDATE users SET 
        bio = COALESCE($1, bio),
        location = COALESCE($2, location),
        birth_date = COALESCE($3, birth_date),
        profile_pic = COALESCE($4, profile_pic),
        twitter = COALESCE($5, twitter),
        instagram = COALESCE($6, instagram),
        linkedin = COALESCE($7, linkedin)
      WHERE id = $8
      RETURNING profile_pic`,
      [bio, location, birthDate, profilePic, twitter, instagram, linkedin, req.user?.id]
    );

    res.json({
      success: true,
      message: "Profile updated successfully",
      profilePic: result.rows[0]?.profile_pic ? s3PublicUrl(result.rows[0].profile_pic) : null,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to update profile" });
  }
});

app.post("/api/profile/uploadAuth", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = profileUploadAuthSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

    const { contentType, fileSize } = parsed.data;
    const key = buildProfileKey(req.user!.id, randomUUID(), contentType);

    const uploadUrl = await presignPutObject(key, contentType, fileSize);

    res.json({ key, uploadUrl, expiresIn: PRESIGNED_URL_EXPIRY_SECONDS });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to create upload authorization" });
  }
});

app.post("/api/photo/uploadAuth", authenticateToken, async (req: AuthRequest, res: Response) => {
  const parsed = uploadAuthSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const userId = req.user!.id;
  const batchId = randomUUID();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const incomingTags = Array.from(new Set(parsed.data.files.flatMap((f) => f.metadata.tags || [])));
    if (incomingTags.length > 0) {
      const userResult = await client.query("SELECT tags FROM users WHERE id = $1", [userId]);
      const currentTags = userResult.rows[0]?.tags || [];
      const mergedTags = Array.from(new Set([...currentTags, ...incomingTags]));
      await client.query("UPDATE users SET tags = $1::jsonb WHERE id = $2", [JSON.stringify(mergedTags), userId]);
    }

    const uploads = [];
    for (const file of parsed.data.files) {
      const uploadId = randomUUID();
      const key = buildOriginalKey(userId, uploadId, file.contentType);
      const meta = file.metadata;

      const insert = await client.query(
        `INSERT INTO photos (title, tags, location, cameraname, iso, aperture, shutterspeed, lens, image_key, thumbnail_key, user_id, batch_id, status)
         VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11, 'uploading')
         RETURNING id`,
        [
          meta.title || "Untitled",
          JSON.stringify(meta.tags || []),
          meta.location || "",
          meta.cameraDetails?.cameraname || "",
          meta.cameraDetails?.iso || "",
          meta.cameraDetails?.aperture || "",
          meta.cameraDetails?.shutterspeed || "",
          meta.cameraDetails?.lens || "",
          key,
          userId,
          batchId,
        ]
      );

      const uploadUrl = await presignPutObject(key, file.contentType, file.fileSize);

      uploads.push({ photoId: insert.rows[0].id, key, uploadUrl });
    }

    await client.query("COMMIT");
    res.status(201).json({ batchId, uploads });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error(error);
    res.status(500).json({ error: "Failed to create upload authorization" });
  } finally {
    client.release();
  }
});

app.post("/api/photo/uploadComplete", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = uploadCompleteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

    const result = await completePhotoUpload(parsed.data.photoId, req.user!.id);
    res.status(result.status).json(result.body);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to complete upload" });
  }
});

app.get("/api/photo/status/:batchId", authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { batchId } = req.params;
    const result = await pool.query(
      `SELECT id, status, image_key, thumbnail_key
       FROM photos WHERE batch_id = $1 AND user_id = $2 ORDER BY id`,
      [batchId, req.user?.id]
    );

    const photos = result.rows.map(toPublicPhoto) as {
      id: number;
      status: string;
      imageUrl: string | null;
      thumbnailUrl: string | null;
    }[];

    res.json({ batchId, ...summarizeBatchStatus(photos), photos });
  } catch (error) {
    res.status(500).json({ error: "Failed to check job status" });
  }
});

app.get("/api/photo/getPhotos/:slug", async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const userResult = await pool.query("SELECT id, email FROM users WHERE LOWER(slug) = LOWER($1)", [slug]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: "Profile not found" });

    const photosResult = await pool.query(
      `SELECT id, title, tags, thumbnail_key, image_key,
              location, cameraname, lens, aperture, iso, shutterspeed, status, batch_id, created_at as "createdAt"
       FROM photos WHERE user_id = $1 ORDER BY created_at DESC`,
      [userResult.rows[0].id]
    );

    const photos = photosResult.rows.map(toPublicPhoto);

    res.json({ photos, uploaderEmail: userResult.rows[0].email });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch photos" });
  }
});

app.get("/api/photo/getInfinitePhotos", async (req: Request, res: Response) => {
  try {
    const take = Math.min(Math.max(parseInt(req.query.take as string) || 20, 1), 50);

    const beforeCreatedAt = req.query.beforeCreatedAt as string | undefined;
    const beforeId = Number(req.query.beforeId);
    const cursor =
      beforeCreatedAt && Number.isInteger(beforeId) && beforeId > 0 && !Number.isNaN(new Date(beforeCreatedAt).getTime())
        ? { createdAt: beforeCreatedAt, id: beforeId }
        : null;

    const selectQuery = `SELECT p.id, p.title, p.tags, p.thumbnail_key, p.image_key,
              p.location, p.cameraname, p.lens, p.aperture, p.iso, p.shutterspeed, p.created_at as "createdAt",
              u.name as "uploaderName", u.profile_pic as "uploaderProfilePic", u.slug as "uploaderSlug"
       FROM photos p
       JOIN users u ON p.user_id = u.id`;

    let result;
    if (!cursor) {
      result = await pool.query(
        `${selectQuery}
         ORDER BY p.created_at DESC, p.id DESC
         LIMIT $1`,
        [take]
      );
    } else {
      result = await pool.query(
        `${selectQuery}
         WHERE (p.created_at, p.id) < ($1::timestamptz, $2)
         ORDER BY p.created_at DESC, p.id DESC
         LIMIT $3`,
        [cursor.createdAt, cursor.id, take]
      );
    }

    const photos = result.rows.map(({ uploaderProfilePic, ...row }) => ({
      ...toPublicPhoto(row),
      uploaderProfilePic: uploaderProfilePic ? s3PublicUrl(uploaderProfilePic) : null,
    }));
    const last = result.rows[result.rows.length - 1];

    res.json({
      photos,
      next: photos.length === take && last ? { createdAt: last.createdAt, id: last.id } : null,
    });
  } catch (error) {
    res.status(500).json({ error: "Could not fetch photos" });
  }
});

const PORT = process.env.BACKEND_PORT || 8000;

const startServer = async () => {
  await initializeDatabase();
  app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
};

startServer();

app.get("/health", (req, res) => res.sendStatus(200));
