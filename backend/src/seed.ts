import { Pool } from "pg";
import dotenv from "dotenv";
import bcrypt from "bcrypt";
import sharp from "sharp";
import { randomUUID } from "crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { buildOriginalKey, buildProfileKey, buildThumbnailKey, s3, S3_BUCKET } from "./lib/s3";

dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const TOTAL_PHOTOS = 100;
const BATCH_ID = "00000000-0000-0000-0000-000000000000";

const gradientSvg = (width: number, height: number, hue: number, label?: string) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue}, 70%, 55%)"/>
      <stop offset="100%" stop-color="hsl(${(hue + 70) % 360}, 70%, 20%)"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#g)"/>
  ${label ? `<text x="${width * 0.06}" y="${height * 0.92}" font-size="${Math.round(width / 16)}" font-family="sans-serif" fill="rgba(255,255,255,0.85)">${label}</text>` : ""}
</svg>`;

const renderJpeg = (width: number, height: number, hue: number, label?: string) =>
  sharp(Buffer.from(gradientSvg(width, height, hue, label))).jpeg({ quality: 82 }).toBuffer();

// Stock photo source: the trailing number is the seed, so each index is a different image.
const stockPhotoUrl = (index: number) => `https://picsum.photos/seed/${index}/1000/750`;

const downloadStockPhoto = async (index: number): Promise<Buffer> => {
  const response = await fetch(stockPhotoUrl(index));
  if (!response.ok) throw new Error(`Stock photo ${index} download failed: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
};

const putObject = (key: string, body: Buffer, contentType: string) =>
  s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: body, ContentType: contentType }));

async function main() {
  console.log("Starting DB seed (S3)...");
  if (!S3_BUCKET) throw new Error("S3_BUCKET_NAME is not set");

  const email = "dummy@example.com";
  const password = "password123";
  const hashedPassword = await bcrypt.hash(password, 10);
  const slug = "dummy_user_" + Math.random().toString(36).substring(2, 6);

  let userId: number;

  const userCheck = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
  if (userCheck.rows.length > 0) {
    userId = userCheck.rows[0].id;
    console.log("Dummy user already exists, reusing id", userId);
  } else {
    const result = await pool.query(
      "INSERT INTO users (name, email, password, slug, bio) VALUES ($1, $2, $3, $4, $5) RETURNING id",
      ["Dummy User", email, hashedPassword, slug, "I am a dummy user to test pagination!"]
    );
    userId = result.rows[0].id;
    console.log("Created dummy user with id:", userId, "and slug:", slug);
  }

  const profileKey = buildProfileKey(userId, randomUUID(), "image/jpeg");
  await putObject(profileKey, await renderJpeg(400, 400, 200, "D"), "image/jpeg");
  await pool.query("UPDATE users SET profile_pic = $1 WHERE id = $2", [profileKey, userId]);

  console.log(`Uploading ${TOTAL_PHOTOS} dummy photos to S3...`);

  for (let i = 0; i < TOTAL_PHOTOS; i++) {
    const uploadId = randomUUID();
    const key = buildOriginalKey(userId, uploadId, "image/jpeg");
    const thumbnailKey = buildThumbnailKey(userId, uploadId);

    const original = await downloadStockPhoto(i + 1);
    const thumbnail = await sharp(original)
      .resize({ width: 400, withoutEnlargement: true })
      .webp({ quality: 70 })
      .toBuffer();

    await putObject(key, original, "image/jpeg");
    await putObject(thumbnailKey, thumbnail, "image/webp");

    await pool.query(
      `INSERT INTO photos (title, tags, location, cameraname, iso, aperture, shutterspeed, lens, image_key, thumbnail_key, user_id, batch_id, status)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'completed')`,
      [
        `Dummy Photo ${i + 1}`,
        JSON.stringify(["dummy", "test", "seed", `tag${i % 5}`]),
        "Dummy Location",
        "Dummy Camera",
        "100",
        "f/2.8",
        "1/200",
        "50mm",
        key,
        thumbnailKey,
        userId,
        BATCH_ID,
      ]
    );

    if ((i + 1) % 10 === 0) console.log(`${i + 1}/${TOTAL_PHOTOS}`);
  }

  console.log(`Successfully seeded ${TOTAL_PHOTOS} photos into S3 and the database`);
}

main()
  .catch((error) => {
    console.error("Error seeding database:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
