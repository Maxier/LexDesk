CREATE FUNCTION oa_set_role_member(members text, person text, selected boolean)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT array_to_string(array_remove(string_to_array(coalesce(members,''),'、'),person)
        || CASE WHEN selected THEN ARRAY[person] ELSE ARRAY[]::text[] END,'、')
$$;

CREATE OR REPLACE VIEW wf_business_members AS
    SELECT r.firm_id,r.id AS role_id,u.id AS user_id,r.business_key
    FROM wf_role_catalog r
    JOIN oa_business_role b ON b.firm_id=r.firm_id AND b.id=r.business_key
    JOIN app_user u ON u.firm_id=b.firm_id
    WHERE r.enabled AND (
        u.id::text=ANY(string_to_array(b."assignedMembers",'、'))
        OR (u.id::text<>ALL(string_to_array(coalesce(b.extra_fields->>'excludedMembers',''),'、'))
            AND EXISTS (
                SELECT FROM role_member m JOIN firm_role fr ON fr.id=m.role_id AND fr.firm_id=m.firm_id
                WHERE m.firm_id=u.firm_id AND m.user_id=u.id AND fr.enabled AND fr.deleted_at IS NULL
                  AND (fr.permissions ? ('oa.'||b.id) OR (b.id='system' AND fr.permissions ? 'roles.manage'))
            ))
    );
