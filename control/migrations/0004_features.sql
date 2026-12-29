-- The parts of a module turned off for a client (lib/features.ts). Nothing is off for anyone until the super admin says so.
ALTER TABLE company ADD COLUMN features_off text[] NOT NULL DEFAULT '{}';
