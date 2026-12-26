WITH targets AS (
    SELECT firm_id, id,
           id IN ('director','lead','partner') OR title IN ('合伙人','管理合伙人','高级合伙人') AS management
    FROM oa_business_role
    WHERE 'cases' = ANY(string_to_array(menus, '、'))
), granted AS (
    UPDATE oa_business_role r
       SET menus = concat_ws('、', r.menus,
           CASE WHEN t.management AND NOT ('firmAnalytics' = ANY(string_to_array(r.menus,'、'))) THEN 'firmAnalytics' END,
           CASE WHEN NOT ('lawyerAnalytics' = ANY(string_to_array(r.menus,'、'))) THEN 'lawyerAnalytics' END)
      FROM targets t
     WHERE r.firm_id = t.firm_id AND r.id = t.id
       AND (t.management OR r.id IN ('lawyer','reviewer'))
    RETURNING r.firm_id
) UPDATE oa_workspace SET revision = revision + 1 WHERE firm_id IN (SELECT firm_id FROM granted);
