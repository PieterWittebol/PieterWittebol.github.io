import PhotoSwipeLightbox from 'photoswipe/lightbox';
import PhotoSwipe from 'photoswipe';
import 'photoswipe/style.css';

// Room for three caption lines (title, location · camera, tags) plus padding
const CAPTION_HEIGHT = 96;

let lightbox: InstanceType<typeof PhotoSwipeLightbox> | null = null;

function destroy() {
  lightbox?.destroy();
  lightbox = null;
}

function init() {
  destroy();
  if (!document.querySelector('#journal')) return;

  const lb = new PhotoSwipeLightbox({
    gallery: '#journal',
    // Resolved at click time, so filtered-out photos never enter the lightbox; DOM order = journal order
    children: '[data-photo]:not([data-filtered-out]) a[data-pswp-width]',
    pswpModule: PhotoSwipe,
    paddingFn: () => ({ top: 0, bottom: CAPTION_HEIGHT, left: 0, right: 0 }),
  });

  lb.on('uiRegister', () => {
    lb.pswp!.ui!.registerElement({
      name: 'caption',
      order: 9,
      isButton: false,
      appendTo: 'root',
      html: '',
      onInit: (el) => {
        el.style.cssText = `position:absolute;bottom:0;left:0;right:0;height:${CAPTION_HEIGHT}px;padding:10px 24px;background:#1d1916;color:#ece7e1;text-align:center;font-size:14px;line-height:1.5;pointer-events:none;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;`;
        lb.pswp!.on('change', () => {
          // One wrapper block, so the <br>-separated lines don't become separate flex items
          const caption = lb.pswp!.currSlide?.data?.element?.getAttribute('data-caption') ?? '';
          el.innerHTML = caption ? `<div>${caption}</div>` : '';
        });
      },
    });
  });

  lb.init();
  lightbox = lb;
}

document.addEventListener('astro:page-load', init);
document.addEventListener('astro:before-swap', destroy);
