'use client';
import Link from 'next/link';
import { CCloseButton, COffcanvas, COffcanvasBody, COffcanvasHeader, COffcanvasTitle } from '@coreui/react';
import { PitchBody, usePitch } from '@/components/PitchCoach';
import { usePanelKeyboard } from '@/components/usePanelKeyboard';

export interface PitchTarget { id: string; name: string }

/** Side panel with the pitch for one stop of the beat. */
export function PitchPanel({ target, onClose }: { target: PitchTarget | null; onClose: () => void }) {
  const state = usePitch(target?.id ?? null);

  const closeRef = usePanelKeyboard(!!target, onClose);

  const a = state.data?.account;
  return (
    <COffcanvas placement="end" visible={!!target} onHide={onClose} aria-labelledby="pitch-title" style={{ width: 'min(560px, 100vw)' }}>
      <COffcanvasHeader className="border-bottom">
        <COffcanvasTitle id="pitch-title" className="h5 mb-0">Pitch coach{target ? `: ${target.name}` : ''}</COffcanvasTitle>
        <CCloseButton ref={closeRef} className="text-reset" onClick={onClose} aria-label="Close the pitch" />
      </COffcanvasHeader>
      <COffcanvasBody>
        {a && <div className="small text-body-secondary mb-2">{a.segment} · {a.tier}-tier ({Math.round(a.score)}/100) · {a.city}</div>}
        <PitchBody state={state} />
        {target && <div className="mt-2"><Link href={`/account/${target.id}`}>Open the full account card →</Link></div>}
      </COffcanvasBody>
    </COffcanvas>
  );
}
