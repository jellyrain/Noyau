exports.planClock = function (at) {
  let now = Date.parse(at);
  const alarms = new Map();
  return {
    now: () => now,
    schedule(at, wake) {
      if (at <= now) queueMicrotask(wake);
      else alarms.set(wake, at);
      return () => alarms.delete(wake);
    },
    set(at) {
      now = Date.parse(at);
      for (const [wake, due] of alarms) {
        if (due <= now) {
          alarms.delete(wake);
          wake();
        }
      }
    },
  };
};
