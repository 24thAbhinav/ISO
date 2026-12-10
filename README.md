# Iso - Professional Photography Platform

**Iso** is a full-stack, portfolio-grade photography platform. Photographers can easily upload, manage, and share their work, while general users can explore an Pinterest-like infinite-scroll gallery of high-resolution images.

![Iso Preview](./Banner.jpg)

---

## High-Level Architecture & Design

Iso is built using **Next.js** for the frontend and **Node.js/Express** for the backend, backed by **PostgreSQL**, **Redis**, and **AWS S3**. The entire application is containerized using **Docker** and managed via **Docker Compose**.

### High-Level Design (HLD)

```mermaid
flowchart LR
    subgraph Browser["Browser - Next.js 15 / React 19"]
        UI["Upload & Gallery UI<br/>(Zustand stores)"]
        AX["Axios API client<br/>JWT header + silent refresh"]
    end

    subgraph API["Express 5 Backend"]
        RT["REST API /api/*"]
        AUTH["JWT auth middleware"]
        PRESIGN["Presign & validate<br/>MIME, 10MB cap, user-scoped keys"]
        COMPLETE["Upload completion<br/>HeadObject verify + enqueue"]
        GALLERY["Gallery serializers<br/>S3 key -> public URL"]
    end

    subgraph BG["Background Processing"]
        Q["BullMQ uploadQueue"]
        W["Worker process<br/>Sharp WebP thumbnail"]
    end

    DB[("PostgreSQL<br/>users · photos · refresh_tokens")]
    REDIS[("Redis<br/>BullMQ")]
    S3[("AWS S3<br/>photos/ · profiles/ · thumbnails")]

    UI --> AX
    AX -->|"HTTPS JSON"| RT
    RT --> AUTH
    AUTH --> PRESIGN
    AUTH --> COMPLETE
    RT --> GALLERY

    PRESIGN -->|"presigned PUT URL"| AX
    AX -->|"direct PUT (file bytes)"| S3
    PRESIGN --> DB
    COMPLETE --> DB
    GALLERY --> DB

    COMPLETE -->|"add job"| Q
    Q --- REDIS
    Q --> W
    W -->|"GetObject original"| S3
    W -->|"PutObject thumbnail"| S3
    W -->|"status updates"| DB

    S3 -->|"public GET (images)"| UI
```

Upload path: the browser never sends file bytes through Express - the backend validates, creates the photo rows, and returns presigned PUT URLs; the browser uploads straight to S3, then asks the backend to verify and queue thumbnail processing. Reads are public S3 GETs of originals/thumbnails.

### System Diagram & Flow

1. **Client (Next.js)** 
   - Provides a dynamic, SSR/CSR-hybrid frontend designed with **TailwindCSS**.
   - Maintains global state using **Zustand**.
   - Utilizes a centralized `Axios` instance (`frontend/lib/api.ts`) that automatically handles authentication headers and token refreshes via interceptors.

2. **API & Server (Node.js/Express)**
   - All backend API endpoints are namespaced under `/api/` (e.g., `/api/auth/login`).
   - Handles authentication, direct database requests, and photo proxy uploads.

3. **Background Worker (BullMQ + Redis)**
   - **Asynchronous Processing**: Image uploads are offloaded to a background worker to ensure the main API remains fast and responsive. 
   - Powered by **BullMQ** and **Redis**, the worker downloads uploaded originals from S3, generates WebP thumbnails with **Sharp**, uploads them back to S3, and updates photo statuses.

4. **Database (PostgreSQL)**
   - No ORMs (like Prisma/TypeORM) are used. The platform queries Postgres using native raw SQL via the `pg` pool library for maximum performance and precise schema control.
   - **Auto-Migrations**: The backend automatically validates and configures the database schema on startup against `backend/schema.sql`.

5. **Storage (AWS S3)**
   - The backend never receives image bytes. It validates the request (auth, MIME type, 10MB size cap), creates the photo record, and returns short-lived presigned **PUT** URLs.
   - The browser uploads each file directly to S3, then calls `POST /api/photo/uploadComplete`; the backend verifies the object with `HeadObject` and enqueues thumbnail processing.
   - Object keys are generated server-side and namespaced per user: `photos/{userId}/{uuid}/original.{ext}`, `photos/{userId}/{uuid}/thumbnail.webp`, `profiles/{userId}/{uuid}.{ext}`.
   - Only reads are public (gallery is public by design); writes require presigned URLs. AWS credentials never reach the frontend.

---

## Security & Authentication (JWT)

Iso utilizes an industry-standard, deeply secure double-token system:

1. **Authentication Flow**:
    - Users sign up or log in using `bcrypt` hashing.
    - On success, the backend generates two JSON Web Tokens:
        - **Access Token** (15-minute expiry).
        - **Refresh Token** (7-day expiry).
    - The **Refresh Token** is delivered securely to the browser via an **HTTP-Only, Secure Cookie** (preventing XSS attacks).
    - The short-lived **Access Token** is returned payload data to be held in memory/localStorage and attached to Axios `Authorization: Bearer <token>` headers.

2. **The Interceptor (Silent Refresh)**:
    - If an Access Token expires, API calls return `401 Unauthorized`.
    - The custom frontend Axios Interceptor detects this and *pauses* the request.
    - It silently pings the backend `/api/auth/refresh` endpoint, validating the HTTP-Only cookie.
    - The backend returns a new Access Token, which the Interceptor dynamically caches before *resuming* the paused request. The user experiences zero interruption.

---

## Tech Stack

### **Frontend**
- **Framework**: Next.js (App Router)
- **Styling**: Tailwind CSS
- **State Management**: Zustand
- **Networking**: Axios

### **Backend**
- **Runtime**: Node.js + Express
- **Database**: PostgreSQL (Raw SQL via `pg`)
- **Queue/Cache**: Redis + BullMQ
- **Authentication**: JWT + Cookie Parser + Bcrypt
- **Storage**: AWS S3 (presigned PUT uploads) + Sharp thumbnails

### **DevOps & Deployment**
- **Containerization**: Docker & Docker Compose
- **CI/CD Pipeline**: GitHub Actions (Build, Push to GHCR, Auto-Deploy)
- **Web Server**: Nginx Reverse Proxy
- **Security**: Certbot (Let's Encrypt SSL/HTTPS)
- **Cloud Hosting**: AWS EC2

---

## Running Locally (Docker)

The easiest way to run the application locally is using Docker. You don't need Postgres or Redis installed on your machine!

### 1. Clone & Configure
```bash
git clone https://github.com/yourusername/iso.git
cd iso
```

Create a `.env` file in the `backend/` directory:
```env
BACKEND_PORT=8000
FRONTEND_URL=http://localhost:3000
NODE_ENV=development

# Database Credentials
DATABASE_URL=postgres://postgres:password@localhost:5432/iso

# Auth Configuration
JWT_SECRET=your_super_secret_access_key
REFRESH_TOKEN_SECRET=your_super_secret_refresh_key

# AWS S3 Storage
AWS_REGION=us-east-1
S3_BUCKET_NAME=your_bucket_name
AWS_ACCESS_KEY_ID=your_access_key
AWS_SECRET_ACCESS_KEY=your_secret_key
# Optional
PRESIGNED_URL_EXPIRY_SECONDS=900
S3_PUBLIC_BASE_URL=
```

The frontend also needs `NEXT_PUBLIC_S3_HOSTNAME` (e.g. `your-bucket.s3.us-east-1.amazonaws.com`) so `next/image` can load photos from S3.

### S3 Bucket Setup

1. **Create the bucket** (General purpose, same region as `AWS_REGION`). Keep default encryption (SSE-S3) and disable Object Lock/versioning if you don't need them.
2. **Block Public Access**: reads must be public for the gallery, so turn *Block all public access* **off** (at minimum the two policy-related toggles). Do not grant public write.
3. **Bucket policy** (public read of objects only - no listing, no writes):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadGetObject",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/*"
    }
  ]
}
```
4. **CORS** (browser uploads fail without it):
```json
[
  {
    "AllowedOrigins": ["http://localhost:3000", "https://your-frontend-domain"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```
5. **IAM permissions** for the backend user/role:
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET-NAME/*"
    }
  ]
}
```
6. **Recommended lifecycle rule**: expire objects under `photos/`/`profiles/` that were never completed, and add a SQL cleanup for rows stuck in `uploading` (abandoned uploads). The app never deletes an original just because thumbnail processing failed.
7. **Test an upload**: log in, open your profile, upload a photo through the UI, and confirm `PUT https://<presigned-url>` returns 200 in the browser network tab, then `POST /api/photo/uploadComplete` returns `{ "success": true }` and the thumbnail appears.

*(Note: The `docker-compose.yml` automatically ignores the `DATABASE_URL` inside `.env` and overwrites it to connect to the Docker DB container).*

### 2. Start the Stack
From the root directory, run:
```bash
docker compose up --build
```
This will spin up 5 containers:
1. `db` (Postgres 15)
2. `redis`
3. `backend` (Express API on Port 8000)
4. `worker` (BullMQ Background Jobs)
5. `frontend` (Next.js on Port 3000)

### 3. Access the App
- Frontend: `http://localhost:3000`
- API Backend: `http://localhost:8000`

---

## Production Deployment (CI/CD)

This repository includes a fully automated GitHub Actions pipeline (`.github/workflows/ci-cd.yml`). 

Every push to the `master` branch triggers the following:
1. **CI**: Builds both frontend and backend to ensure no compilation errors.
2. **Build & Push**: Creates production-optimized Docker images and pushes them to GitHub Container Registry (GHCR).
3. **Deploy**: Connects via SSH to your AWS EC2 instance, pulls the latest images, and gracefully restarts the containers using `docker-compose`.

### Nginx Configuration
In production, Nginx is used as a reverse proxy to route traffic seamlessly on a single domain (e.g., `https://iso-app.duckdns.org`):

- Traffic to `location /api/` → Proxied to the Express backend (Port 8000).
- Traffic to `location /` → Proxied to the Next.js frontend (Port 3000).

---

## License
MIT License – feel free to use and adapt.
