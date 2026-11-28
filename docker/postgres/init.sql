-- One Postgres instance, one DATABASE per service, one LOGIN ROLE per service.
-- Each service can only connect to its own database, so "no cross-service DB reads"
-- is enforced by Postgres permissions rather than by convention.
CREATE ROLE issuance_svc LOGIN PASSWORD 'issuance_pw';
CREATE ROLE verification_svc LOGIN PASSWORD 'verification_pw';

CREATE DATABASE issuance OWNER issuance_svc;
CREATE DATABASE verification OWNER verification_svc;

REVOKE CONNECT ON DATABASE issuance FROM PUBLIC;
REVOKE CONNECT ON DATABASE verification FROM PUBLIC;
