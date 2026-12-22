import { eq, law } from "@bend-bridge/ts";
import { allDone, assigneeOf, complete, completeAll, countOpen, hasUrgent, openTasks, type Task } from "./tasks.ts";

export const completing_marks_done = law((task: Task) => eq(complete(task).done, true));
export const completing_twice_is_once = law((task: Task) => eq(complete(complete(task)), complete(task)));
export const everything_completed_is_all_done = law((tasks: Task[]) => eq(allDone(completeAll(tasks)), true));
export const nothing_open_after_completing_all = law((tasks: Task[]) => eq(openTasks(completeAll(tasks)), []));
export const no_urgent_work_when_all_done = law((tasks: Task[]) => eq(hasUrgent(completeAll(tasks)), false));
export const an_empty_list_has_nothing_open = law(() => eq(countOpen([]), 0));
export const unassigned_goes_to_nobody = law((id: string, title: string) => eq(assigneeOf({ id, title, done: false, priority: "low" }), "nobody"));
