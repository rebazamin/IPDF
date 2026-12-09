import { useEffect, useRef, useState } from 'react';
import type { TextLayer, RenderTask } from 'pdfjs-dist';
import type { PdfPageInfo } from '../../shared/types';
import { useStudioStore, type StudioDocument } from '../store/session';
import { displaySize, pageMatrix } from './coordinates';
import type { LoadedDocument } from './document';
import { MeasureLayer } from './MeasureLayer';
import { Overlay } from './Overlay';
import './textLayer.css';

function usePixelRatio(thumbnail: boolean) {
  const [ratio, setRatio] = useState(window.devicePixelRatio || 1);
  useEffect(() => {
    if (thumbnail) return;
    const query = matchMedia('(resolution: ' + ratio + 'dppx)');
    const update = () => setRatio(window.devicePixelRatio || 1);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [thumbnail, ratio]);
  return thumbnail ? 1 : ratio;
}

function Raster({
  loaded,
  n,
  scale,
  thumbnail,
}: {
  loaded: LoadedDocument;
  n: number;
  scale: number;
  thumbnail: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const ratio = usePixelRatio(thumbnail);
  const [error, setError] = useState('');
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    let live = true;
    let render: RenderTask | undefined;
    let text: TextLayer | undefined;
    let canvas: HTMLCanvasElement | undefined;
    setError('');
    async function draw(node: HTMLDivElement) {
      const key = n + '/' + scale;
      const cached = thumbnail && loaded.thumbnails.get(key);
      if (cached) {
        const image = new Image();
        image.alt = '';
        image.src = cached;
        image.style.cssText = 'width:100%;height:100%';
        node.append(image);
        return;
      }
      const page = await loaded.pdf.getPage(n);
      if (!live) return;
      const viewport = page.getViewport({ scale, rotation: 0 });
      canvas = document.createElement('canvas');
      const density = Math.min(
        ratio,
        8192 / Math.max(viewport.width, viewport.height),
        Math.sqrt(16_000_000 / (viewport.width * viewport.height)),
      );
      canvas.width = Math.max(1, Math.ceil(viewport.width * density));
      canvas.height = Math.max(1, Math.ceil(viewport.height * density));
      canvas.style.cssText = 'width:100%;height:100%;display:block';
      node.append(canvas);
      render = page.render({
        canvas,
        viewport,
        transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
      });
      if (!thumbnail) {
        const layer = document.createElement('div');
        layer.className = 'ipdf-text-layer';
        layer.style.setProperty('--total-scale-factor', String(scale * page.userUnit));
        layer.style.setProperty('--scale-factor', String(scale));
        node.append(layer);
        text = new loaded.TextLayer({
          container: layer,
          viewport,
          textContentSource: page.streamTextContent(),
        });
      }
      await Promise.all([render.promise, text?.render()]);
      if (live && thumbnail) {
        if (loaded.thumbnails.size >= 96) {
          const oldest = loaded.thumbnails.keys().next().value;
          if (oldest !== undefined) loaded.thumbnails.delete(oldest);
        }
        loaded.thumbnails.set(key, canvas.toDataURL('image/png'));
      }
    }
    void draw(target).catch((e: unknown) => {
      if (live) setError(e instanceof Error ? e.message : 'Siden kunne ikke vises.');
    });
    return () => {
      live = false;
      render?.cancel();
      text?.cancel();
      target.replaceChildren();
      if (canvas) canvas.width = canvas.height = 0;
    };
  }, [loaded, n, scale, thumbnail, ratio]);
  return (
    <>
      <div ref={host} className="absolute inset-0" />
      {error && <span role="alert">{error}</span>}
    </>
  );
}

interface Props {
  doc: StudioDocument;
  pageNumber: number;
  widthPx: number;
  heightPx?: number;
  thumbnail?: boolean;
}
export function PageView({ doc, pageNumber, widthPx, heightPx, thumbnail = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const info: PdfPageInfo = doc.state.pages.find((p) => p.pageNumber === pageNumber) ?? doc.state.pages[0]!;
  const view = doc.loaded.geometry[pageNumber - 1]!.view;
  const box = info.cropBox ?? view;
  const size = displaySize(box, info.rotation);
  const scale = widthPx / size.width;
  const height = heightPx ?? Math.round((widthPx * size.height) / size.width);
  const sy = height / size.height;
  const [a, b, c, d, e, f] = pageMatrix(box, info.rotation);
  // Paint and lay out text in the same unrotated viewport, then transform both.
  const transform = [
    a,
    (b * sy) / scale,
    c,
    (d * sy) / scale,
    (a * view.x + c * view.y + e) * scale,
    (b * view.x + d * view.y + f) * sy,
  ];
  return (
    <div
      ref={host}
      className="relative h-full w-full overflow-hidden"
      onPointerDownCapture={(e) => {
        if (
          !thumbnail &&
          doc.selectedAnnotationId &&
          useStudioStore.getState().activeTool === 'select' &&
          !(e.target as Element).closest('[data-annotation]')
        )
          useStudioStore.getState().selectAnnotation(null);
      }}
    >
      {visible && (
        <>
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: view.width * scale,
              height: view.height * scale,
              transformOrigin: '0 0',
              transform: 'matrix(' + transform.join(',') + ')',
            }}
          >
            <Raster loaded={doc.loaded} n={pageNumber} scale={scale} thumbnail={thumbnail} />
          </div>
          <Overlay
            key={doc.state.id + '-' + pageNumber}
            doc={doc}
            info={info}
            box={box}
            thumbnail={thumbnail}
          />
          {!thumbnail && <MeasureLayer doc={doc} info={info} box={box} pxPerPt={scale} />}
        </>
      )}
    </div>
  );
}
