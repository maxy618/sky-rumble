import { PartId } from '../data/aircraft';
import { DamageModelState, PartCondition, getPartCondition } from '../physics/damage';

const CONDITION_FILL: Record<PartCondition, string> = {
  healthy: 'rgba(235, 245, 255, 0.22)',
  damaged: 'rgba(255, 204, 51, 0.72)',
  critical: 'rgba(255, 76, 48, 0.85)',
  detached: 'rgba(25, 32, 42, 0.15)',
};

const CONDITION_STROKE: Record<PartCondition, string> = {
  healthy: 'rgba(255, 255, 255, 0.52)',
  damaged: '#ffdf6b',
  critical: '#ff6e54',
  detached: 'rgba(255, 90, 90, 0.45)',
};

export class DamageDoll {
  private readonly root: HTMLElement;
  private readonly partEls = new Map<PartId, SVGElement>();
  private lastSignature = '';

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'damage-doll';
    this.root.innerHTML = `
      <svg viewBox="0 0 120 110" width="94" height="86" aria-label="Damage diagram">
        <g stroke-width="1.6" stroke-linejoin="round">
          <!-- Propeller -->
          <rect id="doll-propeller" x="42" y="8" width="36" height="5" rx="2.5" />
          <!-- Left & Right Wings -->
          <path id="doll-wing_l" d="M51 35 L10 43 Q6 49 12 56 L51 58 Z" />
          <path id="doll-wing_r" d="M69 35 L110 43 Q114 49 108 56 L69 58 Z" />
          <!-- Landing Gear wheels -->
          <circle id="doll-gear_l" cx="40" cy="40" r="4.5" />
          <circle id="doll-gear_r" cx="80" cy="40" r="4.5" />
          <!-- Horizontal Tail -->
          <path id="doll-tail_h_l" d="M55 83 L33 88 Q31 92 35 96 L55 95 Z" />
          <path id="doll-tail_h_r" d="M65 83 L87 88 Q89 92 85 96 L65 95 Z" />
          <!-- Fuselage -->
          <path id="doll-fuselage" d="M60 14 Q71 16 70 40 L66 86 Q60 98 54 86 L50 40 Q49 16 60 14 Z" />
          <!-- Vertical Tail Fin -->
          <rect id="doll-tail_v" x="58" y="82" width="4" height="19" rx="2" />
          <!-- Internal Engine, Fuel Tank & Pilot -->
          <rect id="doll-engine" x="54" y="17" width="12" height="11" rx="3" />
          <rect id="doll-fuel_tank" x="55" y="30" width="10" height="8" rx="2" />
          <circle id="doll-pilot" cx="60" cy="48" r="4.5" />
        </g>
      </svg>
    `;
    container.appendChild(this.root);

    const ids: PartId[] = [
      'propeller',
      'wing_l',
      'wing_r',
      'gear_l',
      'gear_r',
      'tail_h_l',
      'tail_h_r',
      'fuselage',
      'tail_v',
      'engine',
      'fuel_tank',
      'pilot',
    ];
    for (const id of ids) {
      const el = this.root.querySelector(`#doll-${id}`) as SVGElement | null;
      if (el) this.partEls.set(id, el);
    }
  }

  public update(damage: DamageModelState): void {
    let anyDamaged = false;
    let sig = '';

    for (const [id, el] of this.partEls.entries()) {
      const st = damage.parts[id];
      const cond = getPartCondition(st);
      if (cond !== 'healthy') anyDamaged = true;
      sig += cond[0];
      el.setAttribute('fill', CONDITION_FILL[cond]);
      el.setAttribute('stroke', CONDITION_STROKE[cond]);
      el.setAttribute('stroke-dasharray', cond === 'detached' ? '3 3' : 'none');
    }

    const fullSig = `${anyDamaged ? '1' : '0'}:${sig}`;
    if (fullSig === this.lastSignature) return;
    this.lastSignature = fullSig;
    this.root.style.opacity = anyDamaged ? '0.96' : '0.45';
  }
}
