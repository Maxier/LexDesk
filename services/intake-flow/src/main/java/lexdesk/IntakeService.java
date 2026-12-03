package lexdesk;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.flowable.engine.ProcessEngine;
import org.flowable.spring.SpringProcessEngineConfiguration;
import org.flowable.task.api.Task;
import org.postgresql.ds.PGSimpleDataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;

public final class IntakeService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId ZONE = ZoneId.of("Asia/Hong_Kong");
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final ProcessEngine engine;
    private final JdbcTemplate engineDb;
    private final TransactionTemplate engineTx;

    public static void main(String[] args) throws Exception {
        var service = new IntakeService();
        System.out.println("LexDesk Flowable intake service ready");
        while (!Thread.currentThread().isInterrupted()) {
            try { if (!service.poll()) Thread.sleep(400); }
            catch (org.springframework.dao.DataAccessException | org.springframework.transaction.TransactionException | org.flowable.common.engine.api.FlowableException e) {
                System.err.println("审批服务暂时不可用 " + e.getClass().getSimpleName());
                Thread.sleep(2000);
            }
        }
    }
    IntakeService() {
        var source = new PGSimpleDataSource();
        source.setURL(Objects.requireNonNull(System.getenv("FLOW_JDBC_URL")));
        source.setUser(System.getenv("FLOW_DB_USER")); source.setPassword(System.getenv("FLOW_DB_PASSWORD"));
        var manager = new DataSourceTransactionManager(source);
        db = new JdbcTemplate(source);
        tx = new TransactionTemplate(manager);
        var config = new SpringProcessEngineConfiguration();
        var storage = new PGSimpleDataSource();
        storage.setURL(Objects.requireNonNull(System.getenv("FLOW_ENGINE_JDBC_URL")));
        storage.setUser(source.getUser());
        storage.setPassword(source.getPassword());
        engineDb = new JdbcTemplate(storage);
        if (Objects.equals(db.queryForObject("select current_database()",String.class),
                engineDb.queryForObject("select current_database()",String.class)))
            throw new IllegalStateException("流程引擎必须使用独立数据库");
        var engineManager = new DataSourceTransactionManager(storage);
        engineTx = new TransactionTemplate(engineManager);
        config.setDataSource(storage);
        config.setTransactionManager(engineManager);
        config.setDatabaseSchemaUpdate("true");
        config.setHistory("full");
        config.setAsyncExecutorActivate(false);
        config.setCreateDiagramOnDeploy(false);
        config.setDisableIdmEngine(true);
        config.setDisableEventRegistry(true);
        engine = config.buildProcessEngine();
        engineDb.execute("create table if not exists ld_command_result(command_id uuid primary key,result jsonb not null)");
    }
    private static ObjectNode json(Object value) {
        try { return (ObjectNode)JSON.readTree(value.toString()); }
        catch (Exception e) { throw new IllegalArgumentException("无法读取审批数据",e); }
    }
    private void lock(Object firm) {
        db.queryForList("select pg_advisory_xact_lock(hashtextextended(cast(? as text),0))", firm);
    }
    private boolean poll() {
        var jobs = db.queryForList("select id,firm_id from wf_intake_command where finished_at is null order by created_at limit 1");
        if (jobs.isEmpty()) {
            var releases = db.queryForList("select id,firm_id from wf_release where definition_id is null order by id limit 1");
            if (releases.isEmpty()) return false;
            var r = releases.get(0);
            tx.executeWithoutResult(s -> { lock(r.get("firm_id")); deploy(((Number)r.get("id")).longValue()); });
            return true;
        }
        var id = jobs.get(0).get("id");
        var firm = jobs.get(0).get("firm_id");
        try {
            tx.executeWithoutResult(s -> {
                lock(firm);
                var rows = db.queryForList("select * from wf_intake_command where id=? and finished_at is null for update",id);
                if (!rows.isEmpty()) run(rows.get(0));
            });
        } catch (BusinessError e) {
            tx.executeWithoutResult(s -> {
                lock(firm);
                var rows = db.queryForList("select * from wf_intake_command where id=? and finished_at is null for update",id);
                if (rows.isEmpty()) return;
                var job = rows.get(0);
                var t = read(firm, job.get("task_id")); var c = read(firm, job.get("source_id"));
                t.put("status",job.get("previous_task_status").toString()); c.put("status",job.get("previous_case_status").toString());
                data(t).put("engineError",e.getMessage()); data(c).put("engineError",e.getMessage());
                save(firm,t); save(firm,c);
                finish(id,firm,e.getMessage());
            });
        }
        return true;
    }
    private void finish(Object id,Object firm,String error) {
        db.update("update wf_intake_command set finished_at=clock_timestamp(),error=? where id=?",error,id);
        db.update("update oa_workspace set revision=revision+1 where firm_id=?",firm);
    }
    private ObjectNode read(Object firm,Object id) {
        return json(db.queryForObject("select body::text from oa_workspace_record where firm_id=? and id=?",String.class,firm,id));
    }
    private static ObjectNode data(ObjectNode row) { return (ObjectNode)row.get("data"); }
    private void save(Object firm,ObjectNode row) {
        db.queryForList("select oa_write_record(?,?::jsonb)",firm,row.toString());
    }
    private Map<String,Object> deploy(long release) {
        var r = db.queryForMap("""
            select r.definition_id,v.graph::text as graph,r.firm_id,r.business from wf_release r join flow_version v
            on v.flow_id=r.flow_id and v.version=r.version where r.id=?
            """,release);
        if (r.get("definition_id") == null) {
            var repo = engine.getRepositoryService();
            String definition = engineTx.execute(status -> {
                var existing = repo.createProcessDefinitionQuery().processDefinitionKey("approval_" + release)
                    .processDefinitionTenantId(r.get("firm_id").toString()).latestVersion().singleResult();
                if (existing != null) return existing.getId();
                var deployment = repo.createDeployment().tenantId(r.get("firm_id").toString())
                    .addBpmnModel("approval.bpmn20.xml",IntakeDiagram.model(release,r.get("business").toString(),json(r.get("graph")))).deploy();
                return repo.createProcessDefinitionQuery().deploymentId(deployment.getId()).singleResult().getId();
            });
            db.update("update wf_release set definition_id=?,deployed_at=now() where id=?",definition,release);
            r.put("definition_id",definition);
        }
        return r;
    }
    private static class BusinessError extends RuntimeException { BusinessError(String message) {super(message);} }
    private static void require(boolean condition,String message) { if (!condition) throw new BusinessError(message); }

    private List<String> candidates(Object firm,long release,String node,ObjectNode c,ObjectNode t) {
        return db.queryForList("""
            select id::text from wf_node_users(?,?,?,?,?,?,?) order by 1
            """,String.class,firm,release,node,c.path("owner").asText(),t.path("owner").asText(),data(c).path("lawyer").asText(),t.path("team").asText());
    }
    private static JsonNode node(JsonNode graph,Task task) {
        for (var n : graph.path("nodes")) if (IntakeDiagram.key(n.path("id").asText()).equals(task.getTaskDefinitionKey())) return n;
        throw new IllegalStateException("引擎任务没有对应的设计节点");
    }
    private void notify(Object firm,ObjectNode source,String actor,String id,String title,String recipients) {
        var event = JSON.createObjectNode();
        event.put("id",id); event.put("kind","events"); event.put("owner",actor); event.put("title",title);
        event.put("status","未读"); event.put("date",LocalDate.now(ZONE).toString());
        event.put("caseId",source.path("kind").asText().equals("intake") ? source.path("id").asText() : source.path("caseId").asText());
        event.put("team",source.path("team").asText());
        event.putObject("data").put("source",source.path("id").asText()).put("recipients",recipients);
        event.putArray("history");
        save(firm,event);
        db.update("insert into oa_outbox(id,firm_id,notifications) values(?,?,array[?]::text[])",UUID.randomUUID(),firm,id);
    }
    private void finishArchive(Object firm,ObjectNode request,ObjectNode task,String actor,String person) {
        String caseId = request.path("caseId").asText();
        var matter = read(firm,caseId);
        require(matter.path("status").asText().equals("待归档"),"案件当前不可归档");
        var serial = db.queryForObject("update oa_workspace set serial=serial+1 where firm_id=? returning serial",Integer.class,firm);
        String number = "明档-" + serial;
        var frozen = JSON.createArrayNode();
        var categories = new HashSet<String>();
        for (var body : db.queryForList("""
            select body::text from oa_workspace_record where firm_id=? and body->>'kind'='files'
              and body->>'caseId'=? and body->>'status'<>'已删除'
            order by coalesce(nullif(body->'data'->>'order','')::numeric,0),id
            """,String.class,firm,caseId)) {
            var file = json(body);
            String category = data(file).path("category").asText();
            categories.add(category);
            frozen.addArray().add(file.path("title").asText()).add(data(file).path("version").asText())
                .add(category).add(file.path("id").asText());
            file.put("status","已冻结"); save(firm,file);
        }
        for (String required : data(request).path("requiredMaterials").asText().split("、"))
            require(required.isBlank() || categories.contains(required),"归档材料已变更，缺少：" + required);
        data(request).put("archiveNo",number); data(request).put("frozen",frozen.toString());
        matter.put("status","已归档");
        var h = matter.withArray("history").addObject();
        h.put("at",LocalDateTime.now(ZONE).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        h.put("actor",actor); h.put("by",person); h.put("action","归档验收"); h.put("note",number);
        save(firm,matter);
        var recipients=data(task).path("refundNotice").asText();
        if (!recipients.isBlank()) notify(firm,matter,actor,"WF-" + UUID.randomUUID(),"已归档，可申请退押",recipients);
    }
    private void run(Map<String,Object> job) {
        var firm = job.get("firm_id"); String action = job.get("action").toString();
        long release = ((Number)job.get("release_id")).longValue();
        var t = read(firm,job.get("task_id")); var c = read(firm,job.get("source_id")); var d = data(t);
        var deployed = deploy(release); var graph = json(deployed.get("graph"));
        String business = deployed.get("business").toString();
        require(business.equals(d.path("process").asText()),"发布版本与单据业务不匹配");
        if (action.equals("提交")) {
            var policy = JSON.createObjectNode();
            policy.put("returns",graph.path("allowReturn").asBoolean(true) ? "是" : "否");
            policy.put("withdraw",graph.path("allowWithdraw").asBoolean(true) ? "是" : "否");
            d.put("plan",policy.toString());
        }
        // A committed engine command can be replayed if the enclosing OA transaction loses its commit.
        engineTx.executeWithoutResult(status -> {
            var prior = engineDb.queryForList("select result::text from ld_command_result where command_id=?",String.class,job.get("id"));
            Outcome outcome;
            if (prior.isEmpty()) {
                outcome = advance(job,graph,deployed,t,c,release);
                engineDb.update("insert into ld_command_result values(?,?::jsonb)",job.get("id"),JSON.valueToTree(outcome).toString());
            } else {
                outcome = JSON.convertValue(json(prior.get(0)),Outcome.class);
            }
            try {
                project(job,t,c,release,graph,outcome);
            } catch (BusinessError e) {
                if (prior.isEmpty()) throw e;
                // A committed engine outcome must remain pending until its OA projection succeeds.
                throw new org.springframework.dao.DataIntegrityViolationException("无法重放已提交的审批结果",e);
            }
        });
    }
    private record Outcome(String instance,String previousTask,String stepName,String currentTask,String nodeId,
                           String state,String display,List<String> pending,List<String> pendingSeats) {}
    private void reassign(Map<String,Object> job,Task current,JsonNode node,List<String> eligible,ObjectNode t) {
        var tasks = engine.getTaskService();
        var pending = tasks.getIdentityLinksForTask(current.getId()).stream()
            .filter(link -> "candidate".equals(link.getType()) && link.getUserId()!=null)
            .map(link -> link.getUserId()).distinct().toList();
        boolean all = "all".equals(node.path("approvalMode").asText());
        String due = data(t).path("due").asText();
        boolean overdue = !due.isBlank() && due.compareTo(LocalDate.now(ZONE).toString()) < 0;
        require(overdue || pending.stream().noneMatch(eligible::contains) ||
            (all && !eligible.containsAll(pending)), "该待办已恢复正常，请刷新");
        String target = Objects.toString(job.get("reassign_to"),"");
        require(!job.get("note").toString().isBlank() && eligible.contains(target),"接手人员不可用或缺少改派原因");
        boolean signed = Boolean.TRUE.equals(db.queryForObject("""
            select exists(select from wf_intake_action where instance_id=? and engine_task=? and action='通过' and actor_id=?)
            """,Boolean.class,current.getProcessInstanceId(),current.getId(),job.get("reassign_to")));
        require(!signed,"接手人已在本节点会签");
        if (all) {
            String origin = Objects.toString(job.get("reassign_from"),"");
            require(pending.contains(origin) && !pending.contains(target),"会签待办已变更，请重新选择");
            tasks.deleteCandidateUser(current.getId(),origin);
        } else {
            require(pending.size()!=1 || !pending.contains(target),"接手人与当前待办人相同");
            for (String old : pending) tasks.deleteCandidateUser(current.getId(),old);
        }
        tasks.addCandidateUser(current.getId(),target);
    }
    private Outcome advance(Map<String,Object> job,ObjectNode graph,Map<String,Object> deployed,ObjectNode t,ObjectNode c,long release) {
        var firm = job.get("firm_id");
        String actorId = job.get("actor_id").toString(), action = job.get("action").toString(), note = job.get("note").toString();
        var d = data(t);
        var runtime = engine.getRuntimeService(); var tasks = engine.getTaskService();
        String business = deployed.get("business").toString();
        String instance, previousTask = null, stepName = "提交" + business, terminal = "已通过";
        for (var n : graph.path("nodes")) if (n.path("kind").asText().equals("start")) stepName=n.path("label").asText();
        if (action.equals("提交")) {
            var variables = data(c).deepCopy();
            if (!business.equals("受案") && variables.hasNonNull("applicationForm")) {
                var submitted = json(variables.path("applicationForm").asText());
                for (var field : submitted.path("definition").path("fields")) {
                    String key = field.path("key").asText();
                    String value = submitted.path("answers").path(key).asText();
                    switch (field.path("kind").asText()) {
                        case "amount" -> variables.put("amount", value);
                        case "category" -> variables.put("type", value);
                    }
                }
            }
            instance = runtime.startProcessInstanceById(deployed.get("definition_id").toString(), c.path("id").asText(),
                IntakeDiagram.variables(graph,variables)).getId();
        } else {
            instance = d.path("instanceId").asText();
            Task current = tasks.createTaskQuery().processInstanceId(instance).singleResult();
            require(current != null && current.getId().equals(job.get("expected_task")), "当前节点已变更，请刷新");
            previousTask = current.getId(); stepName = current.getName();
            var n = node(graph,current);
            if (action.equals("撤回")) require(actorId.equals(t.path("owner").asText()),"仅申请人可撤回");
            else if (!action.equals("改派")) {
                var eligible = candidates(firm,release,n.path("id").asText(),c,t);
                boolean assigned = tasks.getIdentityLinksForTask(previousTask).stream()
                    .anyMatch(link -> "candidate".equals(link.getType()) && actorId.equals(link.getUserId()));
                require(eligible.contains(actorId) && assigned,"当前账号没有此节点的办理资格");
            }
            if (action.equals("改派")) {
                reassign(job,current,n,candidates(firm,release,n.path("id").asText(),c,t),t);
            } else if (action.equals("撤回") || action.equals("退补") || (action.equals("拒绝") && !n.path("routeRejection").asBoolean())) {
                terminal = switch(action) { case "撤回" -> "已撤回"; case "退补" -> "待补正"; default -> "已拒绝"; };
                runtime.deleteProcessInstance(instance, action + " " + note);
            } else {
                require(action.equals("通过") || action.equals("拒绝"),"未知的审批操作");
                boolean pass = action.equals("通过");
                if (!pass) terminal = "已拒绝";
                tasks.deleteCandidateUser(previousTask,actorId);
                boolean others = pass && "all".equals(n.path("approvalMode").asText()) &&
                    tasks.getIdentityLinksForTask(previousTask).stream().anyMatch(link -> "candidate".equals(link.getType()) && link.getUserId()!=null);
                if (!others) {
                    tasks.setAssignee(previousTask,actorId);
                    tasks.complete(previousTask,Map.of("approved",pass));
                }
            }
        }
        var current = tasks.createTaskQuery().processInstanceId(instance).singleResult();
        var pending = new ArrayList<String>();
        var pendingSeats = new ArrayList<String>();
        String nodeId = null;
        String state = current == null ? terminal : "审批中";
        String display = state;
        if (current != null) {
            var n = node(graph,current); nodeId = n.path("id").asText(); display = current.getName();
            var eligible = candidates(firm,release,nodeId,c,t);
            if (!current.getId().equals(previousTask)) {
                require(!eligible.isEmpty(),"「" + display + "」没有符合角色、团队和回避条件的待办人");
                for (String user : eligible) tasks.addCandidateUser(current.getId(),user);
                pending.addAll(eligible);
                pendingSeats.addAll(eligible);
            } else {
                for (var link : tasks.getIdentityLinksForTask(current.getId()))
                    if ("candidate".equals(link.getType()) && link.getUserId()!=null) {
                        pendingSeats.add(link.getUserId());
                        if (eligible.contains(link.getUserId())) pending.add(link.getUserId());
                    }
            }
        }
        return new Outcome(instance,previousTask,stepName,current == null ? null : current.getId(),nodeId,state,display,pending,pendingSeats);
    }
    private void project(Map<String,Object> job,ObjectNode t,ObjectNode c,long release,ObjectNode graph,Outcome out) {
        var firm = job.get("firm_id"); var actor = job.get("actor_id");
        String actorId = actor.toString(), action = job.get("action").toString(), note = job.get("note").toString();
        String instance = out.instance(), currentTask = out.currentTask(), state = out.state(), display = out.display();
        String previousTask = out.previousTask(), stepName = out.stepName(), nodeId = out.nodeId();
        var pending = out.pending(); var d = data(t); String kind = c.path("kind").asText();
        String person = db.queryForObject("select display_name from app_user where id=? and firm_id=?",String.class,actor,firm);
        if (action.equals("改派")) {
            String target = db.queryForObject("select display_name from app_user where firm_id=? and id=?",String.class,firm,job.get("reassign_to"));
            String origin = db.queryForObject("""
                select coalesce(string_agg(u.display_name,'、' order by u.display_name),'') from wf_intake_instance i
                join app_user u on u.firm_id=i.firm_id and u.id=any(i.candidate_ids)
                where i.firm_id=? and i.instance_id=? and (cast(? as uuid) is null or u.id=?)
                """,String.class,firm,instance,job.get("reassign_from"),job.get("reassign_from"));
            note = origin + " → " + target + " · " + note;
        }
        if (action.equals("提交")) {
            db.update("insert into wf_intake_instance(instance_id,firm_id,release_id,source_id,task_id,state) values(?,?,?,?,?,'审批中')",
                instance,firm,release,c.path("id").asText(),t.path("id").asText());
        }
        String path = engineDb.queryForObject("""
            select coalesce(jsonb_agg(jsonb_build_object('node_name',act_name_,'node_type',act_type_,
              'activity_key',act_id_,'task_id',task_id_,'started_at',start_time_,'finished_at',end_time_) order by start_time_,transaction_order_,id_),'[]')::text
            from act_hi_actinst where tenant_id_=? and proc_inst_id_=? and act_name_ is not null and act_type_<>'sequenceFlow'
            """,String.class,firm.toString(),instance);
        var keys = new HashMap<String,String>();
        for (var n : graph.path("nodes")) keys.put(IntakeDiagram.key(n.path("id").asText()),n.path("id").asText());
        var activities = json("{\"steps\":" + path + "}").withArray("steps");
        for (var activity : activities)
            ((ObjectNode)activity).put("node_id",keys.get(activity.path("activity_key").asText()));
        db.update("update wf_intake_instance set activity_path=?::jsonb where instance_id=? and firm_id=?",activities.toString(),instance,firm);
        String version = db.queryForObject("select version::text from wf_release where id=?",String.class,release);
        data(c).put("approvalVersion",version); data(c).put("instanceId",instance);
        data(c).put("approvalNode",display); data(c).put("candidateIds",String.join("、",pending));
        d.put("version",version); d.put("instanceId",instance); d.put("node",display);
        d.put("engineTaskId",currentTask == null ? "" : currentTask); d.put("candidateIds",String.join("、",pending));
        d.put("engineError",""); data(c).put("engineError","");
        db.update("""
            update wf_intake_instance set current_task=?,node_id=?,state=?,candidate_ids=string_to_array(?,',')::uuid[],
              ended_at=case when ? then now() end where instance_id=?
            """,currentTask,nodeId,state,String.join(",",out.pendingSeats()==null ? pending : out.pendingSeats()),currentTask==null,instance);
        db.update("""
            insert into wf_intake_action(command_id,instance_id,node_name,engine_task,actor_id,actor_name,action,note)
            values(?,?,?,?,?,?,?,?)
            """,job.get("id"),instance,stepName,previousTask,actor,person,action,note);
        if ("已通过".equals(state) && kind.equals("intake")) {
            var serial = db.queryForObject("update oa_workspace set serial=serial+1 where firm_id=? returning serial",Integer.class,firm);
            var today = LocalDate.now(ZONE);
            data(c).put("caseNo","（" + today.getYear() + "）" + d.path("casePrefix").asText("明律") + "字第" + serial + "号");
            data(c).put("approved",today.toString());
        }
        if (!job.get("disposition").toString().isBlank())
            data(c).put("conflictDecision",job.get("disposition") + " · " + note);
        String result = switch (kind) {
            case "intake" -> "办理中"; case "letters","seals" -> "待签发"; case "invoices" -> "待开票";
            case "deposits","expenses" -> "待付款"; case "archives" -> "已归档"; case "loans" -> "借阅中";
            case "office","applications" -> "已通过"; default -> throw new BusinessError("不支持该审批业务");
        };
        if ("已通过".equals(state) && kind.equals("archives")) finishArchive(firm,c,t,actorId,person);
        t.put("status",state); c.put("status","已通过".equals(state) ? result : state);
        for (var row : List.of(t,c)) {
            var h = row.withArray("history").addObject();
            h.put("at",LocalDateTime.now(ZONE).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
            h.put("by",person); h.put("actor",actorId); h.put("action",action); h.put("note",stepName + (note.isBlank() ? "" : " · " + note));
            if (action.equals("提交") && row == t) h.set("snapshot",json(d.path("snapshot").asText()));
            save(firm,row);
        }
        var recipients = currentTask == null ? List.of(t.path("owner").asText()) : pending;
        if (!recipients.isEmpty()) notify(firm,t,actorId,"WF-" + job.get("id"),
            (currentTask == null ? state : "待办 · " + display) + " · " + c.path("title").asText(),String.join("、",recipients));
        finish(job.get("id"),firm,null);
    }
}
