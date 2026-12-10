CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    slug VARCHAR(255) UNIQUE NOT NULL,
    bio TEXT,
    profile_pic TEXT,
    location VARCHAR(255),
    birth_date VARCHAR(255),
    tags JSONB DEFAULT '[]',
    twitter VARCHAR(255),
    instagram VARCHAR(255),
    linkedin VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS photos (
    id SERIAL PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    tags JSONB DEFAULT '[]',
    location VARCHAR(255),
    cameraname VARCHAR(255),
    lens VARCHAR(255),
    aperture VARCHAR(255),
    iso VARCHAR(255),
    shutterspeed VARCHAR(255),
    thumbnail_url TEXT NOT NULL,
    image_url TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    batch_id UUID,
    status VARCHAR(20) DEFAULT 'completed',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    hashed_token VARCHAR(255) NOT NULL,
    is_revoked BOOLEAN DEFAULT false,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_slug ON users(slug);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_photos_user_id ON photos(user_id);
CREATE INDEX IF NOT EXISTS idx_photos_created_at ON photos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hashed_token ON refresh_tokens(hashed_token);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);

-- S3 migration (idempotent upgrades for existing installations)
ALTER TABLE photos ADD COLUMN IF NOT EXISTS image_key TEXT;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS thumbnail_key TEXT;
ALTER TABLE photos ALTER COLUMN image_url DROP NOT NULL;
ALTER TABLE photos ALTER COLUMN thumbnail_url DROP NOT NULL;
CREATE INDEX IF NOT EXISTS idx_photos_batch_id ON photos(batch_id);
CREATE INDEX IF NOT EXISTS idx_photos_status ON photos(status);
