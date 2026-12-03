CREATE TABLE IF NOT EXISTS wf_form_component (
    code text PRIMARY KEY,
    label text NOT NULL,
    palette_group text NOT NULL CHECK (palette_group IN ('main', 'routing', 'layout')),
    sort_order integer NOT NULL,
    default_required boolean NOT NULL DEFAULT false,
    default_options text[] NOT NULL DEFAULT '{}'
);

ALTER TABLE wf_form_component DROP CONSTRAINT IF EXISTS wf_form_component_palette_group_check;
ALTER TABLE wf_form_component ADD CONSTRAINT wf_form_component_palette_group_check
    CHECK (palette_group IN ('main','routing','layout','aide','subform'));

INSERT INTO wf_form_component (code,label,palette_group,sort_order) VALUES
    ('fc:radio', '单选框', 'main', 100),
    ('fc:checkbox', '多选框', 'main', 101),
    ('fc:input', '输入框', 'main', 102),
    ('fc:textarea', '多行输入框', 'main', 103),
    ('fc:password', '密码输入框', 'main', 104),
    ('fc:inputNumber', '数字输入框', 'main', 105),
    ('fc:select', '选择器', 'main', 106),
    ('fc:switch', '开关', 'main', 107),
    ('fc:slider', '滑块', 'main', 108),
    ('fc:timePicker', '时间', 'main', 109),
    ('fc:timeRange', '时间区间', 'main', 110),
    ('fc:datePicker', '日期', 'main', 111),
    ('fc:dateRange', '日期区间', 'main', 112),
    ('fc:rate', '评分', 'main', 113),
    ('fc:fcRow', '栅格布局', 'layout', 114),
    ('fc:aDivider', '分割线', 'aide', 117),
    ('fc:cascader', '级联选择器', 'main', 118),
    ('fc:upload', '附件上传', 'main', 119),
    ('fc:aTransfer', '穿梭框', 'main', 120),
    ('fc:tree', '树形控件', 'main', 121),
    ('fc:aAlert', '提示', 'aide', 122),
    ('fc:text', '文字', 'aide', 123),
    ('fc:space', '间距', 'layout', 124),
    ('fc:aTabs', '标签页', 'layout', 125),
    ('fc:aButton', '按钮', 'aide', 126),
    ('fc:aButtonGroup', '按钮组', 'aide', 127),
    ('fc:fcEditor', '富文本框', 'main', 128),
    ('fc:group', '子表单', 'subform', 129),
    ('fc:subForm', '分组', 'subform', 130),
    ('fc:aCard', '卡片', 'layout', 131),
    ('fc:aCollapse', '折叠面板', 'layout', 132),
    ('fc:aTreeSelect', '树形选择', 'main', 134),
    ('fc:aTag', '标签', 'aide', 135),
    ('fc:html', 'HTML', 'aide', 136),
    ('fc:fcTable', '表格布局', 'layout', 137),
    ('fc:tableForm', '表格表单', 'subform', 138),
    ('fc:aImage', '图片', 'aide', 140),
    ('fc:signaturePad', '手写签名', 'main', 141),
    ('fc:fcTitle', '标题', 'aide', 142)
ON CONFLICT (code) DO NOTHING;

UPDATE wf_form_component SET label = '附件上传' WHERE code = 'fc:upload' AND label = '上传';

INSERT INTO wf_form_component (code, label, palette_group, sort_order, default_required, default_options)
VALUES
    ('text',     '单行文本', 'main',   10, false, '{}'),
    ('textarea', '多行文本', 'main',   20, false, '{}'),
    ('number',   '数字',     'main',   30, false, '{}'),
    ('date',     '日期',     'main',   40, false, '{}'),
    ('select',   '下拉选择', 'main',   50, false, '{选项一,选项二}'),
    ('amount',   '流程金额', 'routing',60, true,  '{}'),
    ('category', '流程类别', 'routing',70, true,  '{选项一,选项二}'),
    ('fcRow',    '栅格布局', 'layout', 80, false, '{}')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE VIEW wf_form_field AS
SELECT d.firm_id, d.form_id, d.version, d.name AS form_name, f.ordinality AS position,
       f.field->>'key' AS field_key, f.field->>'kind' AS component_code,
       f.field->>'label' AS field_label, (f.field->>'required')::boolean AS required, f.field->'options' AS options
FROM (
    SELECT firm_id, id AS form_id, NULL::integer AS version, name, fields FROM wf_form
    UNION ALL
    SELECT firm_id, form_id, version, name, fields FROM wf_form_version
) d
CROSS JOIN LATERAL jsonb_array_elements(d.fields) WITH ORDINALITY AS f(field, ordinality);
