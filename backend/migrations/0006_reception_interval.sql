-- Optional expected arrival interval; NULL means monitoring is not configured.
ALTER TABLE devices
    ADD COLUMN expected_interval_seconds integer
    CHECK (expected_interval_seconds BETWEEN 10 AND 604800);
GRANT UPDATE (expected_interval_seconds) ON devices TO marivect_app;
