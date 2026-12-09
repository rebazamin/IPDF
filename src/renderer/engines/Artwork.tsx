import type { PdfAnnotation } from '../../shared/types';
import { baselineOffset, cssFamily, textFrame, textPadding } from './fonts';

export function imageContent(a: PdfAnnotation): string {
  if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=\s]+$/i.test(a.content ?? '')) {
    throw new Error('Billedet skal være en PNG- eller JPEG-fil.');
  }
  return a.content!;
}

/** Coordinates are absolute, unrotated physical points for both preview and print. */
export function Artwork({ a }: { a: PdfAnnotation }): React.JSX.Element {
  const { x, y, width, height, color } = a;
  const rect = { x, y, width, height };
  const size = a.fontSize ?? 14;
  switch (a.type) {
    case 'redact':
      return <rect {...rect} fill="#000" />;
    case 'highlight':
      return <rect {...rect} fill={color} />;
    case 'form-text':
    case 'text': {
      const frame = textFrame(a);
      const lines = (
        <svg x={0} y={0} width={frame.length} height={frame.depth} overflow="hidden">
          {a.type === 'form-text' && (
            <rect
              x={0.5}
              y={0.5}
              width={Math.max(0, frame.length - 1)}
              height={Math.max(0, frame.depth - 1)}
              fill="white"
              stroke={color}
            />
          )}
          <text
            fill={color}
            fontSize={size}
            fontFamily={cssFamily(a.fontFamily)}
            fontWeight={a.fontWeight === 'bold' ? 700 : 400}
            fontStyle={a.fontStyle === 'italic' ? 'italic' : 'normal'}
            xmlSpace="preserve"
          >
            {(a.content ?? '').split(/\r?\n/).map((line, i) => (
              <tspan key={i} x={textPadding(a)} y={baselineOffset(size, i, a)}>
                {line}
              </tspan>
            ))}
          </text>
        </svg>
      );
      return (
        <g>
          {a.background && <rect {...rect} fill={a.background} />}
          <g transform={`translate(${frame.corner.x} ${frame.corner.y}) rotate(${-frame.angle})`}>{lines}</g>
        </g>
      );
    }
    case 'form-checkbox':
      return (
        <svg {...rect} viewBox="0 0 20 20" preserveAspectRatio="none">
          <rect x="1" y="1" width="18" height="18" stroke={color} fill="white" />
          {a.content === 'true' && <path d="M4 10 L8 14 L16 5" stroke={color} strokeWidth="2" fill="none" />}
        </svg>
      );
    case 'signature':
    case 'draw':
      if (!a.content) {
        const points = a.points ?? [];
        return points.length === 1 && points[0] ? (
          <circle cx={points[0].x} cy={points[0].y} r={a.strokeWidth / 2} fill={color} />
        ) : (
          <polyline
            points={points.map((p) => p.x + ',' + p.y).join(' ')}
            strokeWidth={a.strokeWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
            fill="none"
            stroke={color}
          />
        );
      }
      // A signature may alternatively carry a scanned image.
      return <image {...rect} href={imageContent(a)} preserveAspectRatio="none" />;
    case 'image':
      return <image {...rect} href={imageContent(a)} preserveAspectRatio="none" />;
  }
}
