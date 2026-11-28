import {createHash} from 'node:crypto';
import type {SesFeedbackConfig,SesFeedbackPolicy} from './ses-feedback-config.ts';

const reviewedDigest='2c9605a4531509f954f6abf07c566cd6642c764a86977445de19d9e37e6ca11c';

export function testVenueSesFeedbackPolicy(input:unknown,digest=reviewedDigest):SesFeedbackPolicy {
 const {scope:{country,providerAccountId,region},policyRevision,revision:bindingRevision,purposes,flows,
  identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,queueUrl,dlqArn,smtpHost,smtpPort}=input as SesFeedbackConfig;
 const binding={country,providerAccountId,region,policyRevision,bindingRevision,purposes,
  identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,queueUrl,dlqArn,smtpHost,smtpPort};
 const ordered=Object.fromEntries(Object.entries(binding).sort(([left],[right])=>left<right?-1:left>right?1:0));
 if(createHash('sha256').update(JSON.stringify(ordered)).digest('hex')!==digest)throw Error('Invalid SES feedback configuration');
 const evidenceId='stockholm-venue-email-trial';
 // The config validator admits only the exact flows implied by the pinned bindings.
 return {country,revision:policyRevision,homeRegion:region,backupRegions:[],
  flows:flows.map(({serviceId,supplierId,accountId,endpoint,dataClass,region})=>({serviceId,supplierId,accountId,endpoint,
   dataClasses:[dataClass],regions:[region],evidenceId,qualified:true})),
  smtpBindings:purposes.map(purpose=>({purpose,evidenceId,host:smtpHost,port:smtpPort,revision:bindingRevision,
   identityArn,venueIdentityArn,configurationSetArn,topicArn,queueArn,dlqArn}))};
}
