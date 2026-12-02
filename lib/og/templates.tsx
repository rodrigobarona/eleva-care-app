/* eslint-disable @next/next/no-img-element -- Satori renders plain <img>, next/image doesn't apply */
import type { ReactNode } from 'react';

import {
  OG_COLORS as C,
  clampText,
  ElevaLogo,
  ElevaMark,
  OG_FONTS as F,
  fitFontSize,
  initials,
  type OgFormat,
  VerifiedBadge,
} from './brand';

/**
 * Share image layouts. Three formats per card:
 * - `og`: 1200×630 link preview (WhatsApp, LinkedIn, Facebook, X, iMessage…)
 * - `square`: 1080×1080 post
 * - `story`: 1080×1920 Instagram / WhatsApp story (text kept out of the top
 *   and bottom ~240px, which the apps cover)
 *
 * All text arrives already in the card's language.
 */

// ------------------------------------------------------------------ pieces

function Eyebrow({ children, color, size }: { children: ReactNode; color: string; size: number }) {
  return (
    <div
      style={{
        display: 'flex',
        fontFamily: F.mono,
        fontWeight: 500,
        fontSize: size,
        letterSpacing: size * 0.16,
        textTransform: 'uppercase',
        color,
      }}
    >
      {children}
    </div>
  );
}

function Pill({
  children,
  background,
  color,
  size,
}: {
  children: ReactNode;
  background: string;
  color: string;
  size: number;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: size * 0.4,
        padding: `${size * 0.42}px ${size * 0.9}px`,
        borderRadius: 999,
        background,
        color,
        fontFamily: F.sans,
        fontWeight: 500,
        fontSize: size,
        lineHeight: 1,
      }}
    >
      {children}
    </div>
  );
}

function Star({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" />
    </svg>
  );
}

/** Expert photo, or their initials on sage when there's none. */
function Photo({
  src,
  name,
  width,
  height,
  radius,
}: {
  src: string | null;
  name: string;
  width: number;
  height: number;
  radius: string | number;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={width}
        height={height}
        style={{ width, height, borderRadius: radius, objectFit: 'cover' }}
      />
    );
  }
  return (
    <div
      style={{
        display: 'flex',
        width,
        height,
        borderRadius: radius,
        alignItems: 'center',
        justifyContent: 'center',
        background: `linear-gradient(160deg, ${C.sage} 0%, ${C.mist} 100%)`,
        color: C.teal,
        fontFamily: F.serif,
        fontWeight: 600,
        fontSize: Math.round(Math.min(width, height) * 0.32),
      }}
    >
      {initials(name)}
    </div>
  );
}

/** Teal panel with soft circles and the leaf mark: the backdrop for portraits. */
function TealPanel({
  width,
  height,
  children,
}: {
  width: number;
  height: number;
  children: ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width,
        height,
        overflow: 'hidden',
        background: `linear-gradient(155deg, ${C.teal} 0%, ${C.tealDeep} 100%)`,
      }}
    >
      <div
        style={{
          position: 'absolute',
          width: width * 1.05,
          height: width * 1.05,
          right: -width * 0.38,
          top: -width * 0.42,
          borderRadius: 9999,
          background: C.sage,
          opacity: 0.32,
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: width * 0.5,
          height: width * 0.5,
          left: -width * 0.16,
          bottom: height * 0.18,
          borderRadius: 9999,
          background: C.coral,
          opacity: 0.22,
        }}
      />
      <div
        style={{
          position: 'absolute',
          display: 'flex',
          left: width * 0.06,
          top: height * 0.06,
          opacity: 0.1,
        }}
      >
        <ElevaMark color={C.white} size={Math.round(width * 0.42)} />
      </div>
      {children}
    </div>
  );
}

/** Arched portrait standing on the bottom edge of a panel. */
function ArchPortrait({
  photo,
  name,
  width,
  height,
  border,
}: {
  photo: string | null;
  name: string;
  width: number;
  height: number;
  border: number;
}) {
  const radius = `${width / 2}px ${width / 2}px 0 0`;
  return (
    <div
      style={{
        display: 'flex',
        padding: `${border}px ${border}px 0 ${border}px`,
        borderRadius: `${width / 2 + border}px ${width / 2 + border}px 0 0`,
        background: C.cream,
      }}
    >
      <Photo src={photo} name={name} width={width} height={height} radius={radius} />
    </div>
  );
}

function NameLine({
  name,
  verified,
  fontSize,
  color,
  maxWidth,
}: {
  name: string;
  verified: boolean;
  fontSize: number;
  color: string;
  maxWidth: number;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: fontSize * 0.22, maxWidth }}>
      <div
        style={{
          display: 'flex',
          fontFamily: F.serif,
          fontWeight: 600,
          fontSize,
          lineHeight: 1.04,
          letterSpacing: -fontSize * 0.02,
          color,
        }}
      >
        {name}
      </div>
      {verified && (
        <div style={{ display: 'flex', paddingBottom: fontSize * 0.1 }}>
          <VerifiedBadge size={Math.round(fontSize * 0.52)} />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------- expert card

export type ExpertCardProps = {
  format: OgFormat;
  name: string;
  /** e.g. "Pelvic health" (primary category) or a generic "Women's health expert". */
  eyebrow: string;
  headline: string;
  /** Other categories, shown as chips. */
  chips: string[];
  photo: string | null;
  verified: boolean;
  /** "Top Expert", or null. */
  topExpert: string | null;
  /** "Sessions in English and Portuguese". */
  sessions: string | null;
  /** "Sessions from 60 €". */
  price: string | null;
  /** "eleva.care/patimota". */
  url: string;
  cta: string;
};

export function ExpertCard(props: ExpertCardProps) {
  if (props.format === 'og') return <ExpertLandscape {...props} />;
  return <ExpertPortrait {...props} />;
}

function ExpertLandscape(p: ExpertCardProps) {
  const name = clampText(p.name, 40);
  const nameSize = fitFontSize(name, { max: 74, min: 50 }, 17);
  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', background: C.cream }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: 720,
          padding: '56px 48px 52px 64px',
        }}
      >
        <ElevaLogo color={C.teal} width={196} />

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <Eyebrow color={C.coralInk} size={19}>
            {clampText(p.eyebrow, 44)}
          </Eyebrow>
          <NameLine
            name={name}
            verified={p.verified}
            fontSize={nameSize}
            color={C.ink}
            maxWidth={600}
          />
          {p.headline && (
            <div
              style={{
                display: 'flex',
                fontFamily: F.sans,
                fontSize: 27,
                lineHeight: 1.38,
                color: C.inkSoft,
                maxWidth: 590,
              }}
            >
              {clampText(p.headline, 96)}
            </div>
          )}
          {(p.topExpert || p.chips.length > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
              {p.topExpert && (
                <Pill background={C.sand} color={C.coralInk} size={19}>
                  <Star size={17} color={C.coralInk} />
                  {p.topExpert}
                </Pill>
              )}
              {p.chips.slice(0, 2).map((chip) => (
                <Pill key={chip} background={C.mist} color={C.teal} size={19}>
                  {clampText(chip, 30)}
                </Pill>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              fontFamily: F.mono,
              fontWeight: 500,
              fontSize: 20,
              color: C.teal,
            }}
          >
            {p.url}
          </div>
          {p.sessions && (
            <div style={{ display: 'flex', fontFamily: F.sans, fontSize: 19, color: C.inkSoft }}>
              {`·  ${clampText(p.sessions, 46)}`}
            </div>
          )}
        </div>
      </div>

      <TealPanel width={480} height={630}>
        <div
          style={{
            position: 'absolute',
            display: 'flex',
            left: 56,
            bottom: 0,
          }}
        >
          <ArchPortrait photo={p.photo} name={p.name} width={352} height={478} border={10} />
        </div>
        {p.price && (
          <div
            style={{
              position: 'absolute',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              left: 28,
              bottom: 44,
              padding: '14px 22px',
              borderRadius: 18,
              background: C.white,
              boxShadow: '0 18px 40px rgba(0, 40, 45, 0.28)',
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 12,
                height: 12,
                borderRadius: 9,
                background: C.coral,
              }}
            />
            <div
              style={{
                display: 'flex',
                fontFamily: F.sans,
                fontWeight: 700,
                fontSize: 22,
                color: C.ink,
              }}
            >
              {p.price}
            </div>
          </div>
        )}
      </TealPanel>
    </div>
  );
}

function ExpertPortrait(p: ExpertCardProps) {
  const story = p.format === 'story';
  const W = 1080;
  const panelH = story ? 1060 : 560;
  const archW = story ? 540 : 400;
  const archH = story ? 660 : 470;
  const name = clampText(p.name, 40);
  const nameSize = fitFontSize(
    name,
    story ? { max: 104, min: 72 } : { max: 84, min: 60 },
    story ? 16 : 18,
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: C.cream,
      }}
    >
      <TealPanel width={W} height={panelH}>
        <div
          style={{
            position: 'absolute',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            left: 72,
            right: 72,
            top: story ? 250 : 64,
          }}
        >
          <ElevaLogo color={C.white} width={story ? 280 : 230} />
          {p.topExpert && (
            <Pill background={C.sand} color={C.coralInk} size={story ? 30 : 24}>
              <Star size={story ? 26 : 21} color={C.coralInk} />
              {p.topExpert}
            </Pill>
          )}
        </div>
        <div
          style={{ position: 'absolute', display: 'flex', left: (W - archW) / 2 - 12, bottom: 0 }}
        >
          <ArchPortrait photo={p.photo} name={p.name} width={archW} height={archH} border={12} />
        </div>
      </TealPanel>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flexGrow: 1,
          justifyContent: 'space-between',
          padding: story ? '64px 80px 250px' : '48px 72px 56px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 26 : 18 }}>
          <Eyebrow color={C.coralInk} size={story ? 28 : 22}>
            {clampText(p.eyebrow, 40)}
          </Eyebrow>
          <NameLine
            name={name}
            verified={p.verified}
            fontSize={nameSize}
            color={C.ink}
            maxWidth={story ? 920 : 936}
          />
          {p.headline && (
            <div
              style={{
                display: 'flex',
                fontFamily: F.sans,
                fontSize: story ? 40 : 30,
                lineHeight: 1.36,
                color: C.inkSoft,
              }}
            >
              {clampText(p.headline, story ? 120 : 90)}
            </div>
          )}
          {story && p.chips.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 6 }}>
              {p.chips.slice(0, 2).map((chip) => (
                <Pill key={chip} background={C.mist} color={C.teal} size={30}>
                  {clampText(chip, 30)}
                </Pill>
              ))}
            </div>
          )}
          {(p.sessions || p.price) && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: story ? 10 : 6,
                marginTop: story ? 10 : 4,
              }}
            >
              {[p.sessions, p.price].filter(Boolean).map((line) => (
                <div
                  key={line}
                  style={{ display: 'flex', alignItems: 'center', gap: story ? 16 : 12 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      width: story ? 12 : 10,
                      height: story ? 12 : 10,
                      borderRadius: 9,
                      background: C.coral,
                    }}
                  />
                  <div
                    style={{
                      display: 'flex',
                      fontFamily: F.sans,
                      fontSize: story ? 32 : 25,
                      color: C.ink,
                    }}
                  >
                    {line}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: story ? 48 : 24,
          }}
        >
          <div
            style={{
              display: 'flex',
              padding: story ? '26px 44px' : '20px 34px',
              borderRadius: 999,
              background: C.teal,
              color: C.white,
              fontFamily: F.sans,
              fontWeight: 700,
              fontSize: story ? 36 : 28,
            }}
          >
            {p.cta}
          </div>
          <div
            style={{
              display: 'flex',
              fontFamily: F.mono,
              fontWeight: 500,
              fontSize: story ? 30 : 24,
              color: C.teal,
            }}
          >
            {p.url}
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ service card

export type ServiceCardProps = {
  format: OgFormat;
  /** "Book a session" or "Private invitation". */
  eyebrow: string;
  serviceName: string;
  /** "with Patricia Mota". */
  withExpert: string;
  expertName: string;
  verified: boolean;
  photo: string | null;
  /** Label/value tiles: duration, price, format. */
  facts: Array<{ label: string; value: string }>;
  /** Shown on private invitation links: the reserved slot. */
  slot: { label: string; date: string; time: string } | null;
  cta: string;
  url: string;
};

export function ServiceCard(props: ServiceCardProps) {
  if (props.format === 'og') return <ServiceLandscape {...props} />;
  return <ServicePortrait {...props} />;
}

function FactTile({ label, value, scale }: { label: string; value: string; scale: number }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8 * scale,
        padding: `${16 * scale}px ${22 * scale}px`,
        borderRadius: 20 * scale,
        background: 'rgba(255, 255, 255, 0.09)',
        border: '1.5px solid rgba(255, 255, 255, 0.18)',
      }}
    >
      <div
        style={{
          display: 'flex',
          fontFamily: F.mono,
          fontWeight: 500,
          fontSize: 14 * scale,
          letterSpacing: 2.2 * scale,
          textTransform: 'uppercase',
          color: C.sage,
        }}
      >
        {label}
      </div>
      <div
        style={{
          display: 'flex',
          fontFamily: F.sans,
          fontWeight: 700,
          fontSize: 25 * scale,
          color: C.white,
        }}
      >
        {value}
      </div>
    </div>
  );
}

/** The "ticket": portrait on top, a perforation, then the CTA or the reserved slot. */
function Ticket({
  p,
  width,
  photoHeight,
  scale,
}: {
  p: ServiceCardProps;
  width: number;
  photoHeight: number;
  scale: number;
}) {
  const notch = 30 * scale;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width,
        borderRadius: 30 * scale,
        background: C.cream,
        boxShadow: '0 30px 60px rgba(0, 25, 28, 0.38)',
        transform: 'rotate(3deg)',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', padding: 14 * scale, paddingBottom: 0 }}>
        <Photo
          src={p.photo}
          name={p.expertName}
          width={width - 28 * scale}
          height={photoHeight}
          radius={`${22 * scale}px ${22 * scale}px ${8 * scale}px ${8 * scale}px`}
        />
      </div>
      {/* perforation */}
      <div style={{ display: 'flex', position: 'relative', height: notch, alignItems: 'center' }}>
        <div
          style={{
            position: 'absolute',
            left: -notch / 2,
            width: notch,
            height: notch,
            borderRadius: 99,
            background: C.tealDeep,
          }}
        />
        <div
          style={{
            display: 'flex',
            flexGrow: 1,
            margin: `0 ${notch}px`,
            borderTop: `${2 * scale}px dashed ${C.sage}`,
          }}
        />
        <div
          style={{
            position: 'absolute',
            right: -notch / 2,
            width: notch,
            height: notch,
            borderRadius: 99,
            background: C.tealDeep,
          }}
        />
      </div>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8 * scale,
          padding: `${6 * scale}px ${26 * scale}px ${26 * scale}px`,
        }}
      >
        <div
          style={{
            display: 'flex',
            fontFamily: F.mono,
            fontWeight: 500,
            fontSize: 14 * scale,
            lineHeight: 1.2,
            letterSpacing: 2.2 * scale,
            textTransform: 'uppercase',
            color: C.coralInk,
          }}
        >
          {p.slot ? p.slot.label : p.cta}
        </div>
        <div
          style={{
            display: 'flex',
            fontFamily: F.serif,
            fontWeight: 600,
            fontSize: (p.slot ? 30 : 27) * scale,
            lineHeight: 1.2,
            color: C.ink,
          }}
        >
          {p.slot ? p.slot.date : clampText(p.expertName, 24)}
        </div>
        {p.slot && (
          <div
            style={{
              display: 'flex',
              fontFamily: F.sans,
              fontWeight: 500,
              fontSize: 22 * scale,
              lineHeight: 1.2,
              color: C.teal,
            }}
          >
            {p.slot.time}
          </div>
        )}
      </div>
    </div>
  );
}

function ServiceBackdrop({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: `linear-gradient(140deg, ${C.teal} 0%, ${C.tealDeep} 70%)`,
      }}
    >
      <div
        style={{
          position: 'absolute',
          width: 820,
          height: 820,
          right: -260,
          top: -300,
          borderRadius: 9999,
          background: C.sage,
          opacity: 0.22,
        }}
      />
      <div
        style={{
          position: 'absolute',
          width: 360,
          height: 360,
          left: -140,
          bottom: -170,
          borderRadius: 9999,
          background: C.coral,
          opacity: 0.25,
        }}
      />
      {children}
    </div>
  );
}

function ServiceLandscape(p: ServiceCardProps) {
  const name = clampText(p.serviceName, 70);
  const nameSize = fitFontSize(name, { max: 66, min: 44 }, 24);
  return (
    <ServiceBackdrop>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: 760,
          padding: '56px 40px 52px 64px',
        }}
      >
        <ElevaLogo color={C.white} width={186} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <Eyebrow color={C.sand} size={19}>
            {p.eyebrow}
          </Eyebrow>
          <div
            style={{
              display: 'flex',
              fontFamily: F.serif,
              fontWeight: 600,
              fontSize: nameSize,
              lineHeight: 1.06,
              letterSpacing: -nameSize * 0.015,
              color: C.white,
              maxWidth: 650,
            }}
          >
            {name}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                fontFamily: F.serif,
                fontStyle: 'italic',
                fontWeight: 500,
                fontSize: 30,
                color: C.mist,
              }}
            >
              {clampText(p.withExpert, 44)}
            </div>
            {p.verified && <VerifiedBadgeOnDark size={28} />}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 14 }}>
          {p.facts.map((fact) => (
            <FactTile key={fact.label} label={fact.label} value={fact.value} scale={1} />
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', position: 'absolute', right: 70, top: 66 }}>
        <Ticket p={p} width={330} photoHeight={300} scale={1} />
      </div>
    </ServiceBackdrop>
  );
}

function ServicePortrait(p: ServiceCardProps) {
  const story = p.format === 'story';
  const s = story ? 1.55 : 1.2;
  const name = clampText(p.serviceName, 70);
  const nameSize = fitFontSize(
    name,
    story ? { max: 96, min: 66 } : { max: 70, min: 48 },
    story ? 20 : 18,
  );
  const heading = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 26 : 18 }}>
      <Eyebrow color={C.sand} size={story ? 28 : 22}>
        {p.eyebrow}
      </Eyebrow>
      <div
        style={{
          display: 'flex',
          fontFamily: F.serif,
          fontWeight: 600,
          fontSize: nameSize,
          lineHeight: 1.06,
          color: C.white,
        }}
      >
        {name}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            fontFamily: F.serif,
            fontStyle: 'italic',
            fontWeight: 500,
            fontSize: story ? 42 : 32,
            color: C.mist,
          }}
        >
          {clampText(p.withExpert, 44)}
        </div>
        {p.verified && <VerifiedBadgeOnDark size={story ? 40 : 30} />}
      </div>
    </div>
  );
  return (
    <ServiceBackdrop>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          padding: story ? '250px 80px 250px' : '64px 72px 60px',
          justifyContent: 'space-between',
        }}
      >
        <ElevaLogo color={C.white} width={story ? 270 : 210} />

        {story ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 64 }}>
            {heading}
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <Ticket p={p} width={560} photoHeight={500} scale={1.5} />
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
            <div style={{ display: 'flex', width: 500 }}>{heading}</div>
            <Ticket p={p} width={390} photoHeight={400} scale={1.15} />
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 34 : 24 }}>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {p.facts.map((fact) => (
              <FactTile key={fact.label} label={fact.label} value={fact.value} scale={s} />
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              fontFamily: F.mono,
              fontWeight: 500,
              fontSize: story ? 32 : 26,
              color: C.sand,
            }}
          >
            {p.url}
          </div>
        </div>
      </div>
    </ServiceBackdrop>
  );
}

/** The verified check, ringed in white so it reads on teal. */
function VerifiedBadgeOnDark({ size }: { size: number }) {
  return (
    <div style={{ display: 'flex', borderRadius: 999, background: C.white, padding: 2 }}>
      <VerifiedBadge size={size} />
    </div>
  );
}

// --------------------------------------------------------------- page card

export type PageCardProps = {
  format: OgFormat;
  eyebrow: string;
  title: string;
  subtitle: string;
  /** Site photo (data URI); pages without one show the leaf mark instead. */
  photo: string | null;
  /** Category chips (home page). */
  chips: string[];
  url: string;
};

export function PageCard(p: PageCardProps) {
  const title = clampText(p.title, 80);
  if (p.format === 'og') {
    const titleSize = fitFontSize(title, { max: 64, min: 44 }, 34);
    return (
      <div style={{ display: 'flex', width: '100%', height: '100%', background: C.cream }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: 720,
            padding: '56px 48px 52px 64px',
          }}
        >
          <ElevaLogo color={C.teal} width={196} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <Eyebrow color={C.coralInk} size={19}>
              {p.eyebrow}
            </Eyebrow>
            <div
              style={{
                display: 'flex',
                fontFamily: F.serif,
                fontWeight: 600,
                fontSize: titleSize,
                lineHeight: 1.08,
                letterSpacing: -titleSize * 0.015,
                color: C.ink,
                maxWidth: 610,
              }}
            >
              {title}
            </div>
            <div
              style={{
                display: 'flex',
                fontFamily: F.sans,
                fontSize: 25,
                lineHeight: 1.4,
                color: C.inkSoft,
                maxWidth: 590,
              }}
            >
              {clampText(p.subtitle, 120)}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {p.chips.length > 0 ? (
              p.chips.slice(0, 3).map((chip) => (
                <Pill key={chip} background={C.mist} color={C.teal} size={18}>
                  {chip}
                </Pill>
              ))
            ) : (
              <div
                style={{
                  display: 'flex',
                  fontFamily: F.mono,
                  fontWeight: 500,
                  fontSize: 20,
                  color: C.teal,
                }}
              >
                {p.url}
              </div>
            )}
          </div>
        </div>
        <TealPanel width={480} height={630}>
          {p.photo ? (
            <div style={{ position: 'absolute', display: 'flex', left: 56, bottom: 0 }}>
              <ArchPortrait
                photo={p.photo}
                name="Eleva Care"
                width={352}
                height={478}
                border={10}
              />
            </div>
          ) : (
            <div style={{ position: 'absolute', display: 'flex', left: 80, top: 155 }}>
              <ElevaMark color={C.cream} size={320} />
            </div>
          )}
        </TealPanel>
      </div>
    );
  }

  const story = p.format === 'story';
  const panelH = story ? 1000 : 520;
  const archW = story ? 540 : 380;
  const archH = story ? 640 : 430;
  const titleSize = fitFontSize(
    title,
    story ? { max: 92, min: 64 } : { max: 74, min: 52 },
    story ? 30 : 32,
  );
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: C.cream,
      }}
    >
      <TealPanel width={1080} height={panelH}>
        <div style={{ position: 'absolute', display: 'flex', left: 72, top: story ? 250 : 64 }}>
          <ElevaLogo color={C.white} width={story ? 280 : 230} />
        </div>
        {p.photo ? (
          <div
            style={{
              position: 'absolute',
              display: 'flex',
              left: (1080 - archW) / 2 - 12,
              bottom: 0,
            }}
          >
            <ArchPortrait
              photo={p.photo}
              name="Eleva Care"
              width={archW}
              height={archH}
              border={12}
            />
          </div>
        ) : (
          <div
            style={{
              position: 'absolute',
              display: 'flex',
              left: (1080 - archW) / 2,
              bottom: story ? 120 : 60,
            }}
          >
            <ElevaMark color={C.cream} size={archW} />
          </div>
        )}
      </TealPanel>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flexGrow: 1,
          justifyContent: 'space-between',
          padding: story ? '64px 80px 250px' : '48px 72px 56px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: story ? 26 : 18 }}>
          <Eyebrow color={C.coralInk} size={story ? 28 : 22}>
            {p.eyebrow}
          </Eyebrow>
          <div
            style={{
              display: 'flex',
              fontFamily: F.serif,
              fontWeight: 600,
              fontSize: titleSize,
              lineHeight: 1.08,
              color: C.ink,
            }}
          >
            {title}
          </div>
          <div
            style={{
              display: 'flex',
              fontFamily: F.sans,
              fontSize: story ? 38 : 28,
              lineHeight: 1.4,
              color: C.inkSoft,
            }}
          >
            {clampText(p.subtitle, story ? 150 : 110)}
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            fontFamily: F.mono,
            fontWeight: 500,
            fontSize: story ? 30 : 24,
            color: C.teal,
          }}
        >
          {p.url}
        </div>
      </div>
    </div>
  );
}
