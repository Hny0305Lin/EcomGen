// Queue constructors are never used in the browser. Only enqueue and queueKindForJobType are shared.
export class Queue { constructor() { throw Error('Redis is unavailable'); } }
export {Queue as Redis};
