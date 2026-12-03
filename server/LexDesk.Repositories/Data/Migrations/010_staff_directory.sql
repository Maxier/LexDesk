ALTER TABLE app_user ADD COLUMN office_phone text NOT NULL DEFAULT '' CHECK(length(office_phone)<=48);
UPDATE app_user u SET office_phone=p.phone FROM oa_staff_profile p
WHERE p.firm_id=u.firm_id AND p.id=u.id::text AND p.phone IS NOT NULL AND length(p.phone)<=48;
