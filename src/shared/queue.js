// One worker keeps history and database updates ordered and caps CPU/API load.
function createQueue({ maxPending = 50, onError = console.error } = {}) {
  let tail = Promise.resolve();
  let pending = 0;
  return {
    add(task) {
      if (pending >= maxPending) return false;
      pending++;
      tail = tail
        .then(task)
        .catch(onError)
        .finally(() => {
          pending--;
        });
      return true;
    },
    idle: () => tail,
    get pending() {
      return pending;
    },
  };
}
module.exports = { createQueue };
