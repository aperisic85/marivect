ALTER TABLE sensors ADD COLUMN digital boolean NOT NULL DEFAULT false;
GRANT UPDATE (digital) ON sensors TO marivect_app;

-- Keep raw samples and protocol units intact when a channel is reclassified.
CREATE FUNCTION channel_value(raw_value double precision, digital boolean)
RETURNS double precision LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 SELECT CASE WHEN digital THEN CASE WHEN raw_value > 0.5 THEN 1.0 ELSE 0.0 END ELSE raw_value END
$$;
