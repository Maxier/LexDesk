package lexdesk;

import com.fasterxml.jackson.databind.JsonNode;
import org.flowable.bpmn.model.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.*;

final class IntakeDiagram {
    static String key(String id) {
        return "n" + UUID.nameUUIDFromBytes(id.getBytes(StandardCharsets.UTF_8)).toString().replace("-", "");
    }

    static BpmnModel model(long release, String business, JsonNode graph) {
        var model = new BpmnModel();
        var process = new org.flowable.bpmn.model.Process();
        process.setId("approval_" + release);
        process.setName(business + "审批");
        model.addProcess(process);
        var routed = new HashSet<String>();
        int count = 0;
        for (var n : graph.path("nodes")) {
            var id = key(n.path("id").asText());
            FlowNode node = switch (n.path("kind").asText()) {
                case "start" -> new StartEvent();
                case "end" -> new EndEvent();
                case "approval" -> new UserTask();
                case "condition" -> new ExclusiveGateway();
                default -> throw new IllegalArgumentException("未知节点类型");
            };
            node.setId(id);
            node.setName(n.path("label").asText());
            process.addFlowElement(node);
            var position = new GraphicInfo();
            position.setX(n.path("x").asDouble()); position.setY(n.path("y").asDouble());
            position.setWidth(node instanceof UserTask ? 160 : 48); position.setHeight(56);
            model.addGraphicInfo(id, position);
            if (node instanceof UserTask && n.path("routeRejection").asBoolean()) {
                var gateway = new ExclusiveGateway();
                gateway.setId(id + "_out");
                process.addFlowElement(gateway);
                connect(process, ++count, id, gateway.getId(), null);
                routed.add(id);
            }
        }
        for (var e : graph.path("edges")) {
            var source = key(e.path("source").asText());
            String condition = switch(e.path("branch").asText("")) {
                case "yes" -> "${" + source + "_match}";
                case "no" -> "${!" + source + "_match}";
                case "approved" -> "${approved}";
                case "rejected" -> "${!approved}";
                default -> null;
            };
            connect(process, ++count, routed.contains(source) ? source + "_out" : source, key(e.path("target").asText()), condition);
        }
        return model;
    }

    private static void connect(org.flowable.bpmn.model.Process process, int index, String source, String target, String condition) {
        var flow = new SequenceFlow(source, target);
        flow.setId("edge_" + index);
        flow.setConditionExpression(condition);
        process.addFlowElement(flow);
    }

    static Map<String,Object> variables(JsonNode graph, JsonNode form) {
        var result = new HashMap<String,Object>();
        for (var n : graph.path("nodes")) {
            if (!"condition".equals(n.path("kind").asText())) continue;
            boolean amount = "amount".equals(n.path("field").asText());
            String value = n.path("value").asText();
            String actual = form.path("amount").asText("");
            int cmp = amount ? new BigDecimal(actual.isBlank() ? "0" : actual).compareTo(new BigDecimal(value))
                             : form.path(switch(n.path("field").asText()) {
                                 case "letterStage" -> "letterStage";
                                 case "letterDeposit" -> "letterDeposit";
                                 default -> "type";
                             }).asText().compareTo(value);
            boolean matches = switch (n.path("operator").asText(amount ? "gte" : "eq")) {
                case "gte" -> cmp >= 0; case "gt" -> cmp > 0; case "lte" -> cmp <= 0;
                case "lt" -> cmp < 0; case "eq" -> cmp == 0; case "ne" -> cmp != 0;
                default -> throw new IllegalArgumentException("未知的条件操作符");
            };
            result.put(key(n.path("id").asText()) + "_match", matches);
        }
        return result;
    }
}
