-- Whoever runs Erpello (docs/decisions/004-operator.md). Kept apart from "identity" on purpose: a company's owner can
-- make reset links for the people of that company, and no such link may ever open this.
CREATE TABLE operator_account (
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

-- One-use links that make an operator's sign-in, or set it up again. Only scripts/company.ts makes them.
CREATE TABLE operator_link (
  token_hash text PRIMARY KEY,
  email text NOT NULL CHECK (email = lower(email)),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operator_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operator_id text REFERENCES operator_account(id) ON DELETE SET NULL,
  action text NOT NULL,
  company_id text REFERENCES company(id) ON DELETE SET NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Who was invited as the owner, so the operator's list says whom to write to.
ALTER TABLE company ADD COLUMN owner_email text;
