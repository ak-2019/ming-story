function createCancellationState(res) {
  const state = { cancelled: false };
  res.on('close', () => {
    if (!res.writableEnded) state.cancelled = true;
  });
  return state;
}

function openSseStream(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });
  const cancellation = createCancellationState(res);
  const send = data => {
    if (!res.destroyed && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };
  return { cancellation, send };
}

module.exports = { createCancellationState, openSseStream };
