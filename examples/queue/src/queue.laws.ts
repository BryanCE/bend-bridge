import { eq, implies, law } from "@bend-bridge/ts";
import { enqueue, finish, hasRoom, ids, size, start, urgentFirst, weight, type Job, type Priority, type Queue } from "./queue.ts";

export const urgent_outweighs_all = law((p: Priority) => eq(weight("urgent") >= weight(p), true));
export const enqueue_grows_by_one = law((queue: Queue, job: Job) => eq(size(enqueue(queue, job)), size(queue) + 1));
export const enqueue_leaves_running = law((queue: Queue, job: Job) => eq(enqueue(queue, job).running, queue.running));
export const start_keeps_every_job = law((queue: Queue) => eq(size(start(queue)), size(queue)));
export const start_with_no_room_changes_nothing = law((queue: Queue) => implies(!hasRoom(queue), () => eq(start(queue), queue)));
export const start_on_empty_changes_nothing = law((queue: Queue) => eq(start({ ...queue, waiting: [] }), { ...queue, waiting: [] }));
export const finishing_a_missing_job_changes_nothing = law((queue: Queue, id: string) => eq(finish({ ...queue, running: [] }, id, { ok: true }), { ...queue, running: [] }));
export const success_never_fails_a_job = law((queue: Queue, id: string) => eq(finish(queue, id, { ok: true }).failed, queue.failed));
export const sorting_keeps_the_count = law((jobs: Job[]) => eq(urgentFirst(jobs).length, jobs.length));
export const an_id_for_each_job = law((jobs: Job[]) => eq(ids(jobs).length, jobs.length));
export const no_slots_means_no_room = law((queue: Queue) => eq(hasRoom({ ...queue, maxRunning: 0 }), false));
