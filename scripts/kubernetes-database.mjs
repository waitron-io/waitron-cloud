export async function cleanUp(failure, action) {
  try {
    await action();
  } catch (error) {
    if (!failure) throw error;
    throw new AggregateError([failure, error], `${failure.message}\nCleanup failed: ${error.message}`);
  }
}
