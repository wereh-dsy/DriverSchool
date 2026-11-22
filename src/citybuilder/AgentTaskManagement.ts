import type { CityProject } from './types';

/** Removes the commission, never its accepted geometry or immutable application receipts. */
export function removeBuilderTask(project:CityProject,taskId:string):boolean {
 const exists=project.agentTasks.some(t=>t.id===taskId)||project.engineeringWorkspace?.bindings.some(b=>b.task.taskId===taskId);
 if(!exists)return false;
 project.agentTasks=project.agentTasks.filter(t=>t.id!==taskId);
 project.agentResults=project.agentResults.filter(r=>r.taskId!==taskId);
 if(project.engineeringWorkspace){project.engineeringWorkspace.bindings=project.engineeringWorkspace.bindings.filter(b=>b.task.taskId!==taskId);project.engineeringWorkspace.results=project.engineeringWorkspace.results.filter(r=>r.taskId!==taskId);}
 for(const plan of project.interchangePlans??[])plan.taskIds=plan.taskIds.filter(id=>id!==taskId);
 for(const object of project.cityObjects){object.agentTaskIds=object.agentTaskIds.filter(id=>id!==taskId);if(!object.agentTaskIds.length&&object.status==='agent-pending')object.status='draft';}
 for(const work of project.engineering)if(work.taskId===taskId){work.taskId=undefined;work.agentTask=false;}
 return true;
}
