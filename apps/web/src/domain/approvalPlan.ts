export interface ApprovalStep {
  id: string
  name: string
  mode: string
  alternate: boolean
  people: { id:string; name:string }[]
}
export interface SubmissionPlan { name:string; version:number; nodes:ApprovalStep[] }
export interface ApprovalAction { task?:string; node:string; actor:string; action:string; at:string; note:string; nodeId?:string }
export interface ApprovalActivity { node_id?:string; node_name:string; node_type:string; task_id?:string; finished_at?:string }
export interface ApprovalTrace {
  state:string; current?:string; pending:string[]; activities:ApprovalActivity[]; actions:ApprovalAction[]
  plan:SubmissionPlan; forecast:boolean
}
