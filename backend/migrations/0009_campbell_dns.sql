ALTER TABLE campbell_profiles DROP CONSTRAINT campbell_profiles_endpoint_check;
ALTER TABLE campbell_profiles ADD CONSTRAINT campbell_profiles_endpoint_check CHECK (char_length(endpoint) BETWEEN 1 AND 259);
