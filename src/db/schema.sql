-- Enable UUID generation (built-in on PostgreSQL 13+, pgcrypto ensures compatibility)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users (Students & Admins)
CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name          VARCHAR(100) NOT NULL,
    email         VARCHAR(150) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role          VARCHAR(20) NOT NULL DEFAULT 'STUDENT' CHECK (role IN ('STUDENT', 'ADMIN')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. PDF Courses (Handwritten Notes & Roadmaps)
CREATE TABLE IF NOT EXISTS pdf_products (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title         VARCHAR(200) NOT NULL,
    slug          VARCHAR(220) UNIQUE NOT NULL,
    category      VARCHAR(30) NOT NULL CHECK (category IN ('HANDWRITTEN_NOTES', 'ROADMAP')),
    short_desc    TEXT NOT NULL,
    full_desc     TEXT NOT NULL,
    price_paise   INTEGER NOT NULL CHECK (price_paise >= 0),
    page_count    INTEGER CHECK (page_count IS NULL OR page_count > 0),
    thumbnail_url TEXT NOT NULL,
    preview_url   TEXT,              -- Public watermarked sample (2-3 pages)
    storage_key   TEXT NOT NULL,     -- Private S3/R2 object key (or local private key) for full PDF
    is_published  BOOLEAN NOT NULL DEFAULT TRUE,
    is_archived   BOOLEAN NOT NULL DEFAULT FALSE,
    created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Orders (Payment Gateway Audit Trail)
CREATE TABLE IF NOT EXISTS orders (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    pdf_id             UUID NOT NULL REFERENCES pdf_products(id) ON DELETE RESTRICT,
    amount_paise       INTEGER NOT NULL CHECK (amount_paise >= 0),
    currency           VARCHAR(10) NOT NULL DEFAULT 'INR',
    gateway_order_id   VARCHAR(100) UNIQUE,
    gateway_payment_id VARCHAR(100) UNIQUE,
    status             VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'FAILED')),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Student Enrollments (Source of Truth for "My Courses" Access)
CREATE TABLE IF NOT EXISTS enrollments (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pdf_id     UUID NOT NULL REFERENCES pdf_products(id) ON DELETE RESTRICT,
    order_id   UUID REFERENCES orders(id) ON DELETE SET NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, pdf_id) -- Prevents duplicate ownership records
);

-- 5. Download Audit Logs (Rate limiting & piracy monitoring)
CREATE TABLE IF NOT EXISTS download_logs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pdf_id        UUID NOT NULL REFERENCES pdf_products(id) ON DELETE CASCADE,
    ip_address    VARCHAR(45),
    user_agent    TEXT,
    downloaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Helpful indexes
CREATE INDEX IF NOT EXISTS idx_pdf_products_published_category
    ON pdf_products (is_published, is_archived, category);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status);
CREATE INDEX IF NOT EXISTS idx_enrollments_user_id ON enrollments (user_id, granted_at DESC);
CREATE INDEX IF NOT EXISTS idx_download_logs_user_pdf ON download_logs (user_id, pdf_id, downloaded_at DESC);
