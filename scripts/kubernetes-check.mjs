// --node-loss checks three control planes without venue images.
// The loss checks need three owned nodes, 10 GiB RAM and 30 GiB disk. Use the approved shared Docker wrapper.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {runKubernetesNodeLoss} from './kubernetes-node-loss.mjs';

async function runKubernetesCli() {
  assert.deepEqual(process.argv.slice(2), ['--node-loss'], 'kubernetes.target');
  try {process.stdout.write(JSON.stringify(await runKubernetesNodeLoss()) + '\n');}
  catch (error) {
    if (error.diagnostic) {process.stderr.write('Kubernetes command failure ' + JSON.stringify(error.diagnostic) + '\n'); delete error.diagnostic;}
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runKubernetesCli().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
