-- Defence-in-depth validation at the database layer (the API validates first).
ALTER TABLE "Geofence"   ADD CONSTRAINT geofence_lat_range    CHECK (latitude BETWEEN -90 AND 90);
ALTER TABLE "Geofence"   ADD CONSTRAINT geofence_lng_range    CHECK (longitude BETWEEN -180 AND 180);
ALTER TABLE "Geofence"   ADD CONSTRAINT geofence_radius_range CHECK ("radiusM" BETWEEN 25 AND 50000);
ALTER TABLE "Device"     ADD CONSTRAINT device_battery_range  CHECK ("batteryLevel" IS NULL OR "batteryLevel" BETWEEN 0 AND 1);
ALTER TABLE "Location"   ADD CONSTRAINT location_accuracy_pos CHECK ("accuracyM" IS NULL OR "accuracyM" >= 0);
ALTER TABLE "DevicePolicy" ADD CONSTRAINT policy_heartbeat_range CHECK ("heartbeatIntervalSec" BETWEEN 60 AND 86400);
ALTER TABLE "DevicePolicy" ADD CONSTRAINT policy_location_range  CHECK ("locationIntervalSec" BETWEEN 60 AND 86400);
ALTER TABLE "Setting"    ADD CONSTRAINT setting_retention_pos CHECK (
  "retentionActivityDays" BETWEEN 1 AND 3650 AND "retentionLocationDays" BETWEEN 1 AND 3650 AND
  "retentionScreenshotDays" BETWEEN 1 AND 3650 AND "retentionNotificationDays" BETWEEN 1 AND 3650 AND
  "retentionAuditDays" BETWEEN 30 AND 3650 AND "offlineAlertMinutes" BETWEEN 5 AND 10080);
ALTER TABLE "ConsentRecord" ADD CONSTRAINT consent_device_info_required CHECK ('DEVICE_INFO' = ANY (scopes));

-- Audit log is append-only: block UPDATE at the database level.
CREATE OR REPLACE FUNCTION audit_log_no_update() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'AuditLog rows are append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION audit_log_no_update();
