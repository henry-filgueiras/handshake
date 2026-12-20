/**
 * The Observatory's Picture tab: what is drawing the instrument, how well,
 * against which clock — and what the picture means.
 *
 * Measurements and meanings are kept in separate sections on purpose. The
 * first are facts about this machine at this moment. The legend is the
 * mapping the renderer implements (view/afterimage/display.ts), stated; it
 * says nothing about whether the result is beautiful or helps anyone play.
 */
import { esc } from './inspector';

type Json = Record<string, unknown>;
const get = (o: unknown, ...path: string[]): unknown => path.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Json)[k] : undefined), o);
const text = (v: unknown, unit = ''): string => (v === null || v === undefined ? '—' : `${typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(1)) : String(v)}${unit}`);

function select(key: string, value: unknown, options: [string, string][]): string {
  return `<select data-visual="${key}">${options.map(([v, label]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
}

const row = (label: string, value: string, note = ''): string => `<tr><td>${label}</td><td class="wrap">${value}${note ? ` <span class="obs-dim">${note}</span>` : ''}</td></tr>`;

export function renderPicture(report: Json): string {
  const settings = (report.settings ?? {}) as Json;
  const renderer = (report.renderer ?? {}) as Json;
  const frames = (report.frames ?? {}) as Json;
  const clock = (report.clock ?? {}) as Json;
  const census = (report.census ?? {}) as Json;
  const tally = report.tally as Json | null;
  const scheduling = (report.scheduling ?? {}) as Json;
  const afterimage = report.treatment === 'afterimage';
  const theatrical = report.policy === 'theatrical';
  const latencyQuality = get(clock, 'latency', 'quality');
  const latencyNote =
    latencyQuality === 'reported'
      ? 'as the browser reports it'
      : latencyQuality === 'partial'
        ? 'the browser reports only its own buffer, not the device: wireless output will be later than this'
        : 'this browser reports nothing: assumed zero';
  const plans = ((census.plans as Json[] | undefined) ?? [])
    .map((p) => `<tr><td>decision ${text(p.decisionId)}</td><td>${esc(String(p.strategy))}, decided ${text(p.decidedAtSeconds, ' s')}: ${text(p.intended)} intended${Number(p.abandoned) > 0 ? `, <b>${text(p.abandoned)} given up</b> (${esc(String(p.cause))})` : ''}</td></tr>`)
    .join('');

  return `
    <h4>Treatment</h4>
    <div class="obs-form">
      <label>picture</label>${select('treatment', settings.treatment, [['afterimage', 'Afterimage (WebGL2)'], ['classic', 'Classic (Canvas 2D)']])}
      <label>quality</label>${select('quality', settings.quality, [['auto', 'automatic'], ['high', 'high'], ['medium', 'medium'], ['low', 'low']])}
      <label>shows</label>${select('policy', settings.policy, [['theatrical', 'theatrical: preparation, intentions, what is given up'], ['experimental', 'experimental: actions only (as in a blind session)']])}
      <label>motion</label>${select('motion', settings.motion, [['auto', 'follow the system setting'], ['full', 'full'], ['reduced', 'reduced']])}
      <label>picture later by</label><span><input type="range" data-visual="calibrationMs" min="-150" max="400" step="5" value="${text(settings.calibrationMs)}"> <span class="obs-mono">${text(settings.calibrationMs)} ms</span></span>
    </div>
    <p class="obs-note">Switching changes the picture and nothing else: both treatments are fed the same events and neither can reach the simulation. <b>V</b> switches while playing. If sound arrives after the picture (wireless headphones), move the last slider right until a note's light and its sound meet.</p>
    ${report.fallback ? `<p class="obs-warn"><b>Fallback.</b> ${esc(String(report.fallback))}</p>` : ''}

    <h4>Measured here</h4>
    <table class="obs-table narrow"><tbody>
      ${row('drawing', esc(text(renderer.backend)))}
      ${row('quality in use', text(report.qualityInUse), ((report.adaptations as string[] | undefined) ?? []).length ? esc((report.adaptations as string[]).join('; ')) : settings.quality === 'auto' ? 'no automatic change so far' : '')}
      ${row('resolution', `${text(renderer.width)} × ${text(renderer.height)}`, `${text(renderer.pixelRatio)} px per point${afterimage ? (renderer.hdr ? ', floating-point colour' : ', 8-bit colour') : ''}`)}
      ${row('frame interval', `${text(frames.meanMs, ' ms')} mean · ${text(frames.p95Ms, ' ms')} 95th · ${text(frames.maxMs, ' ms')} worst`, `${text(frames.fps)} fps over the last ${Math.min(240, Number(frames.count) || 0)} frames; ${text(frames.over33Ms)} longer than 33 ms`)}
      ${row('script time per frame', text(renderer.cpuMs, ' ms'), 'building and submitting the frame. Time on the GPU cannot be read from a web page; the frame interval is the evidence for it.')}
      ${afterimage ? row('drawn last frame', `${text(renderer.segments)} segments · ${text(renderer.sprites)} sprites · ${text(renderer.sources)} wave sources`) : ''}
      ${row('reduced motion', report.reducedMotion ? 'yes' : 'no')}
      ${Number(renderer.contextLosses) > 0 ? row('context losses', text(renderer.contextLosses)) : ''}
    </tbody></table>

    <h4>Clocks</h4>
    <table class="obs-table narrow"><tbody>
      ${row('simulation', `tick ${text(clock.simulationTick)}`)}
      ${row('picture', `tick ${text(clock.presentationTick)}`, `${text(clock.behindAudioClockMs, ' ms')} behind the audio clock`)}
      ${row('output latency used', text(get(clock, 'latency', 'usedMs'), ' ms'), `${latencyNote}; base ${text(get(clock, 'latency', 'baseMs'), ' ms')}, device ${text(get(clock, 'latency', 'outputMs'), ' ms')}`)}
      ${row('your correction', text(clock.calibrationMs, ' ms'))}
      ${row('output timestamp', text(clock.outputTimestampLagMs, ' ms'), 'the browser’s other estimate of the same delay; shown for comparison, not used')}
      ${row('audio', esc(text(clock.audio)), `clock resynchronised ${text(clock.resyncs)} times (each seek, pause and resume is one)`)}
      ${row('notes scheduled', text(scheduling.notes), `${text(scheduling.late)} late · least time in hand ${text(scheduling.minSlackMs, ' ms')} (each is committed ≥ 120 ms ahead)`)}
    </tbody></table>

    <h4>In the picture now</h4>
    <table class="obs-table narrow"><tbody>
      ${row('sounding', text(census.sounding), 'notes with energy left — the reeds and the wave field')}
      ${row('past', text(census.past), 'marks beyond the tips')}
      ${row('committed', text(census.committed), 'motor commands issued and not yet due')}
      ${theatrical ? row('intended', text(census.intended), 'planned notes not yet committed') : ''}
      ${theatrical ? row('given up', text(census.abandoned), `energy ${text(census.abandonedEnergy)}`) : ''}
      ${theatrical ? row('considered', text(census.considered), 'unchosen proposals still fading') : ''}
      ${theatrical ? row('awaited', text(census.anticipating), 'open reply windows') : ''}
      ${plans}
    </tbody></table>
    ${theatrical ? '' : '<p class="obs-dim">The experimental policy reads impulses and motor commands only, so intentions, alternatives and expectations are not in the scene at all.</p>'}
    ${tally ? `<p class="obs-dim obs-mono wrap">primitives by meaning: ${esc(Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(' · '))}</p>` : ''}

    <h4>What the picture means</h4>
    <p><b>Radius is time.</b> Inside the ring is the future, the reeds are the present, beyond their tips is the past. Everything moves outward.</p>
    <table class="obs-table narrow legend"><tbody>
      ${row('amber', 'you')}
      ${row('teal', 'the counterpart')}
      ${row('pale', 'both at once: on one reed, or where your waves meet')}
      ${row('violet-grey', 'prepared and given up')}
      ${row('a reed moving', 'a note sounding there. It vibrates as a string plucked where it was touched would; it glows with the note’s remaining energy.')}
      ${row('rings in the dark', 'waves from each sounding note, one speed for all, shorter for higher notes. Fringes appear only where both of you are sounding; nothing draws them (see Interference, below).')}
      ${row('a dot drifting outward', 'a note that was played: a minute to fade. A line joins notes of one phrase.')}
      ${row('a ring round a dot', 'known already: a phrase of yours the counterpart recognised, or one of its own recalled from memory. <i>theatrical</i>')}
      ${row('a thread arcing between phrases', 'ancestry: this answer was made from that phrase. <i>theatrical</i>')}
      ${row('the inner circle', 'one second from now')}
      ${row('hollow teal ring, inside', 'a note the counterpart intends: placed at its reed’s angle, at the radius of its time. It can still be abandoned. <i>theatrical</i>')}
      ${row('solid, tethered to a reed', 'committed: the motor command is issued (≥ 120 ms ahead) and cannot be recalled')}
      ${row('faint dots near the centre, briefly', 'what the other strategies proposed when it decided, at the weight the policy gave each. They were never timed, so they have no radius. <i>theatrical</i>')}
      ${row('dashed amber ring, inside', 'the end of the window in which it expects your reply, approaching. <i>theatrical</i>')}
      ${row('a ring that stops and frays', 'an intended note given up: it will never reach the ring. Debris and the violet ring are sized by the energy the dropped notes would have had. <i>theatrical</i>')}
      ${row('glow at a reed’s base', 'warmth: where playing has accumulated')}
      ${row('light under your finger', 'the touch itself, drawn the moment it happens. Everything it causes is drawn when it is heard.')}
    </tbody></table>
    <p class="obs-note"><b>What is not information.</b> The trail behind moving things, the bloom, the grain and the vignette are embellishment: they carry no simulation property. The slow breathing of the room before a session is presentation only. The level of the output (when audio is running) brightens the room slightly; it is measured from the sound, not from the simulation.</p>
    <p class="obs-note"><b>Interference.</b> Each sounding note is a source of circular waves; all waves travel at one speed, so a higher note has a shorter wavelength and a faster rhythm. Your waves and the counterpart’s are summed separately and then multiplied: the product is bright only where both are present. For two notes of the same pitch the fringes stand still, as hyperbolas between the two reeds; for different pitches they travel, faster for wider intervals. So turn-taking leaves the chamber clear, and playing together — the counterpart accompanying you, or you cutting across it — fills it. That difference was not drawn; it is what the sum does.</p>
    <p class="obs-note"><b>Limits.</b> The glow of a sounding note follows a model of the instrument’s envelopes, not a measurement of the sound; the room’s reverberation is not shown. The wavelengths compress four octaves into a range that fits a screen, so intervals are ordered correctly but not to scale. An intention is shown from the tick the organism decided it — never earlier, including during replay. In a blind session the experimental policy is forced and this panel is sealed.</p>`;
}
