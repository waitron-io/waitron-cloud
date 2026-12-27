import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
/** A new folder holding a two-day certificate for this machine. Whoever asked for it removes the folder. */
export function localhostCertificate(){
 const directory=mkdtempSync(join(tmpdir(),'cloud-localhost-')),caFile=join(directory,'cert.pem'),keyFile=join(directory,'key.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',keyFile,'-out',caFile],{stdio:'ignore'});
 return {directory,caFile,ca:readFileSync(caFile,'utf8'),key:readFileSync(keyFile)};
}
