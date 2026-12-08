import React from 'react';
import { deviceConnectionReadiness } from '../lib/deviceConnectionReadiness.mjs';
import './DeviceConnectionReadiness.css';

/**
 * Admin-only informational component. Pass confirmed, authorized physical-
 * device data -- not demo/simulator readings -- from the existing page.
 * This intentionally performs no network calls and modifies no device data.
 */
export default function DeviceConnectionReadiness({
  registered = false,
  verified = false,
  latestTelemetryReceivedAt = null,
  lastServerContactAt = null,
  latestPhysicalAlarmReceivedAt = null,
  firmwareTestStatus = 'not_tested',
  showExperimentalFirmwareNotice = true,
  now = new Date(),
}) {
  const data = deviceConnectionReadiness({registered,verified,latestTelemetryReceivedAt,latestPhysicalAlarmReceivedAt,firmwareTestStatus,now});
  return (
    <section className="al-firmware-card" aria-labelledby="al-firmware-card-title">
      <div className="al-firmware-card__heading">
        <div><h3 id="al-firmware-card-title">Physical device connection</h3><p>Verified evidence for this monitor, separate from simulated data.</p></div>
        <span className={`al-firmware-chip al-firmware-chip--${data.readyForPhysicalPilot ? 'complete':'pending'}`}>
          {data.readyForPhysicalPilot ? 'Pilot-ready':'Testing pending'}
        </span>
      </div>
      <p className="al-firmware-card__server-contact">
        Last recorded server contact: <strong>{lastServerContactAt && !Number.isNaN(new Date(lastServerContactAt).getTime())
          ? new Date(lastServerContactAt).toLocaleString() : 'None'}</strong>. This may include simulator data and is not proof of a physical connection.
      </p>
      {showExperimentalFirmwareNotice && (
        <p className="al-firmware-card__notice"><strong>{data.firmware.label}.</strong> An endpoint-only firmware change has not yet proven authentication or data-upload compatibility.</p>
      )}
      <ol className="al-firmware-steps">
        {data.steps.map(step => <li key={step.id}>
          <span className={`al-firmware-dot al-firmware-dot--${step.state}`} aria-hidden="true" />
          <span><strong>{step.label}</strong><small>{step.detail}</small></span>
          <span className="al-firmware-stepstate">{step.state === 'complete'?'Confirmed':step.state === 'stale'?'Stale':'Pending'}</span>
        </li>)}
      </ol>
    </section>
  );
}
