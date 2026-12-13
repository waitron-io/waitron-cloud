export function cookieNames(secure: boolean) {
  return {session: secure ? '__Host-cloud_session' : 'cloud_session', csrf: secure ? '__Host-cloud_csrf' : 'cloud_csrf'};
}
