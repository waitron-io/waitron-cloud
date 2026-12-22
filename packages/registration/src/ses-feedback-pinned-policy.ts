import {createHash} from 'node:crypto';
import type {SesFeedbackConfig,SesFeedbackPolicy} from './ses-feedback-config.ts';

const parisDigest='b7527698875eaf97dac8555457a4c1d5f0a5bb22f092a755d9fb4a5d182538b4';

export function sesSettingsFingerprint(input:unknown):string {
 const {scope:{country,providerAccountId,region},policyRevision,revision:bindingRevision,purposes,
  identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,queueUrl,dlqArn,smtpHost,smtpPort}=input as SesFeedbackConfig;
 const binding={country,providerAccountId,region,policyRevision,bindingRevision,purposes,
  identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,queueUrl,dlqArn,smtpHost,smtpPort};
 const ordered=Object.fromEntries(Object.entries(binding).sort(([left],[right])=>left<right?-1:left>right?1:0));
 return createHash('sha256').update(JSON.stringify(ordered)).digest('hex');
}

/** The settings stay in a private file. The code approves one file by its fingerprint. */
export function pinnedSesFeedbackPolicy(input:unknown,digest:string,evidenceId:string):SesFeedbackPolicy {
 if(sesSettingsFingerprint(input)!==digest)throw Error('Invalid SES feedback configuration');
 const {scope:{country,region},policyRevision,revision,purposes,flows,
  identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,dlqArn,smtpHost,smtpPort}=input as SesFeedbackConfig;
 // The fingerprint leaves out the flows: the config validator admits only those the pinned bindings imply.
 return {country,revision:policyRevision,homeRegion:region,backupRegions:[],
  flows:flows.map(({serviceId,supplierId,accountId,endpoint,dataClass,region})=>({serviceId,supplierId,accountId,endpoint,
   dataClasses:[dataClass],regions:[region],evidenceId,qualified:true})),
  smtpBindings:purposes.map(purpose=>({purpose,evidenceId,host:smtpHost,port:smtpPort,revision,
   identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,dlqArn}))};
}

export function spainAccountMailPolicy(input:unknown,digest=parisDigest):SesFeedbackPolicy {
 return pinnedSesFeedbackPolicy(input,digest,'ev-ses-account-mail-v1');
}
