-- The control database: which companies exist, where each one's database is, and who may sign in to which.
-- It holds no business records (docs/decisions/001-tenancy.md).
CREATE TABLE company (
  id text PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  -- Encrypted with DATA_ENCRYPTION_KEY and tied to this company's id (lib/seal.ts).
  database_url_sealed text NOT NULL,
  -- Database updates go to this company first (scripts/migrate-companies.ts).
  is_canary boolean NOT NULL DEFAULT false,
  schema_version text,
  schema_error text,
  schema_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One person. The same person can belong to several companies.
CREATE TABLE identity (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  totp_secret text,
  totp_enabled_at timestamptz,
  totp_last_step integer,
  totp_backup_codes text[] NOT NULL DEFAULT '{}',
  sessions_revoked_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- user_id is the person's row in that company's own database, where their role lives.
CREATE TABLE membership (
  identity_id text NOT NULL REFERENCES identity(id) ON DELETE CASCADE,
  company_id text NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (identity_id, company_id),
  UNIQUE (company_id, user_id)
);
CREATE INDEX membership_company ON membership(company_id);

-- One-use links: join a company, or set a new password. Only the link's hash is kept.
CREATE TABLE access_link (
  token_hash text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('join', 'reset')),
  company_id text NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  email text NOT NULL CHECK (email = lower(email)),
  identity_id text REFERENCES identity(id) ON DELETE CASCADE,
  clears_two_step boolean NOT NULL DEFAULT false,
  -- Made with scripts/company.ts by whoever runs Erpello, not by a company's owner.
  by_operator boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind = 'join' OR identity_id IS NOT NULL)
);
CREATE INDEX access_link_person ON access_link(company_id, user_id);

CREATE TABLE rate_limit (key text PRIMARY KEY, count integer NOT NULL, reset_at timestamptz NOT NULL);
CREATE INDEX rate_limit_reset ON rate_limit(reset_at);
