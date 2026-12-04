/**
 * Abatement Link v2.36 -- conservative physical-device readiness presentation.
 * This module never infers verification or delivery from a registered serial.
 * Feed it trusted fields from the existing authenticated server data model.
 */
export function deviceConnectionReadiness(input = {}) {
  const {
    registered = false,
    verified = false,
    latestTelemetryReceivedAt = null,
    latestPhysicalAlarmReceivedAt = null,
    firmwareTestStatus = 'not_tested',
    now = new Date(),
    staleAfterMinutes = 10,
  } = input;

  const nowMs = new Date(now).getTime();
  const freshnessMs = Number(staleAfterMinutes) * 60_000;
  function validInstant(value) {
    if (!value || !Number.isFinite(nowMs)) return null;
    const ms = new Date(value).getTime();
    // Future timestamps are not evidence of a recent, valid upload.
    return Number.isFinite(ms) && ms <= nowMs + 60_000 ? ms : null;
  }
  const lastReading = validInstant(latestTelemetryReceivedAt);
  const lastAlarm = validInstant(latestPhysicalAlarmReceivedAt);
  const isRecent = lastReading !== null && Number.isFinite(freshnessMs) && freshnessMs > 0 && nowMs - lastReading <= freshnessMs;
  const status = ['not_tested','in_progress','validated','failed'].includes(firmwareTestStatus)
    ? firmwareTestStatus : 'not_tested';
  const steps = [
    {id:'registration', label:'Device registration', state: registered ? 'complete' : 'pending', detail:registered?'Serial registered in Abatement Link':'Register device serial first'},
    {id:'verification', label:'Physical login / verification', state: verified ? 'complete' : 'pending', detail:verified?'Confirmed by device verification record':'Not yet confirmed from physical monitor'},
    {id:'telemetry', label:'Physical telemetry', state:lastReading === null?'pending':isRecent?'complete':'stale', detail:lastReading === null?'No confirmed physical upload yet':isRecent?'Recent device data received':'No recent device data (check timestamp)'},
    {id:'alarm', label:'Physical alarm exercise', state:lastAlarm === null?'pending':'complete', detail:lastAlarm === null?'No physical ALARM test recorded':'Physical alarm event recorded'},
  ];
  const firmware = {
    state: status,
    label:({not_tested:'Experimental firmware — not tested',in_progress:'Experimental firmware — being tested',validated:'Firmware test marked validated',failed:'Firmware test marked failed'})[status],
  };
  return {steps, firmware, readyForPhysicalPilot: Boolean(registered && verified && isRecent && status==='validated')};
}
