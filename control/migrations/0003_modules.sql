-- What each company has bought (lib/modules.ts). Companies from before this had everything there was.
ALTER TABLE company ADD COLUMN modules text[] NOT NULL DEFAULT '{}';
UPDATE company SET modules = '{stock,buying}';
