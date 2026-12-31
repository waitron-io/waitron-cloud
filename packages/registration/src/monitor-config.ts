import type {MonitorConfig} from './monitoring.ts';

function bounded(value:number,min:number,max:number){
 if(!Number.isInteger(value)||value<min||value>max)throw new Error('invalid_monitor_config');
 return value;
}
export function validatedMonitorConfig(config:MonitorConfig={}){
 return {...(config.weeklyBackupAlerts===true?{weeklyBackupAlerts:true}:{}),...(config.skipTestAlerts===true?{skipTestAlerts:true}:{}),
  ...(config.silentBoxAlerts===true?{silentBoxAlerts:true}:{}),quietSeconds:bounded(config.quietSeconds??0,0,604800),reminderSeconds:bounded(config.reminderSeconds??0,0,604800),
  probeStaleSeconds:bounded(config.probeStaleSeconds??300,1,86400)};
}
export function alertSettings(env:NodeJS.ProcessEnv){
 return {silentBoxAlerts:env.CLOUD_SILENT_BOX_ALERTS==='1',weeklyBackupAlerts:env.CLOUD_WEEKLY_BACKUP_ALERTS==='1',skipTestAlerts:env.CLOUD_SKIP_TEST_ALERTS==='1'};
}
export function monitorConfigFromEnv(env:NodeJS.ProcessEnv):MonitorConfig{
 function value(name:string){const raw=env[name];if(raw===undefined)return undefined;if(raw.trim()==='')throw new Error('invalid_monitor_config');return Number(raw);}
 return validatedMonitorConfig({...alertSettings(env),quietSeconds:value('CLOUD_MONITOR_QUIET_SECONDS'),reminderSeconds:value('CLOUD_MONITOR_REMINDER_SECONDS'),
  probeStaleSeconds:value('CLOUD_REMOTE_PROBE_STALE_SECONDS')});
}
