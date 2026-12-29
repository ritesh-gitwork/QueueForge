import {
  dispatch,
  promoteDelayedJobs,
  reconcile,
} from "../../packages/queue-core/index.js";
import { scheduleTick } from "../../packages/queue-core/schedules.js";
import { loop } from "../../packages/logger/index.js";
let cursor = 0n;
loop(async () => {
  for (let i = 0; i < 8 && (await dispatch()) === 64; i++) {
    /* drain a bounded batch */
  }
}, 100);
loop(promoteDelayedJobs, 200);
loop(async () => {
  for (let i = 0; i < 20 && (await scheduleTick()); i++) {
    /* allow other replicas to race */
  }
}, 250);
loop(async () => {
  cursor = await reconcile(cursor);
}, 1500);
