(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };
  const fmt = n => String(n).padStart(2, '0');
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const pages = $('pages'), drawer = $('drawer'), viewer = $('viewer');
  const header = document.querySelector('.top');
  const stage = $('stage'), slide = $('slide'), large = $('large');
  const sheets = [], buttons = [], queue = new Map();
  let key, book, total, current = 1, raf = 0, observer;
  const chapter = n => book.chapters.filter(c => c.first <= n).pop();
  const currentPage = n => sheets[n-1];
  const encoder = new TextEncoder();

  // The fragment stays in the browser. Only encrypted bytes cross the network.
  async function read(name) {
    const version = name === 'catalog.bin' || name.startsWith('30-') ? '?v=5' :
      name.startsWith('32-') ? '?v=4' : '';
    const response = await fetch('media/' + name + version, {
      credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error'
    });
    if (!response.ok) throw new Error('Resource unavailable');
    const sealed = new Uint8Array(await response.arrayBuffer());
    return crypto.subtle.decrypt({
      name: 'AES-GCM', iv: sealed.subarray(0,12), additionalData: encoder.encode(name)
    }, key, sealed.subarray(12));
  }

  function gate(title, note, retry = false) {
    $('gate-title').textContent = title;
    $('gate-note').textContent = note;
    $('retry').hidden = !retry;
  }
  $('retry').onclick = () => location.reload();
  window.addEventListener('hashchange', () => location.reload());

  async function start() {
    const secret = location.hash.slice(1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) {
      gate('공유 링크가 필요합니다', '받으신 포트폴리오 링크를 끝까지 복사해 열어 주세요.');
      return;
    }
    if (!window.crypto?.subtle) {
      gate('브라우저에서 열어 주세요', '최신 Safari 또는 Chrome에서 전체 링크를 열어 주세요.');
      return;
    }
    try {
      const bytes = Uint8Array.from(atob(secret.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
      key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
      bytes.fill(0);
      book = JSON.parse(new TextDecoder().decode(await read('catalog.bin')));
    } catch (e) {
      if (e.name === 'OperationError' || e.name === 'InvalidCharacterError') {
        gate('링크를 확인해 주세요', '받으신 링크가 정확한지 확인하거나 새 링크를 요청해 주세요.');
      } else {
        gate('포트폴리오를 열 수 없습니다', '인터넷 연결을 확인한 뒤 다시 시도해 주세요.', true);
      }
      return;
    }
    total = book.pages.length;
    document.title = book.title;
    $('owner').textContent = book.name;
    $('mail').textContent = book.mail;
    $('mail').href = 'mailto:' + book.mail;
    setupNavigation();
    setupPages();
    $('portfolio').hidden = false;
    $('gate').hidden = true;
    observePages();
    updatePosition();
  }

  let lastScrollY = Math.max(0, window.scrollY);
  let revealTimer;
  function revealHeader() {
    clearTimeout(revealTimer);
    header.classList.remove('scrolling-down');
  }
  function trackHeader() {
    const y = Math.max(0, window.scrollY);
    if (y === lastScrollY) return;
    if (y > lastScrollY && !drawer.open && !viewer.open) {
      header.classList.add('scrolling-down');
      clearTimeout(revealTimer);
      revealTimer = setTimeout(revealHeader, 200);
    } else {
      revealHeader();
    }
    lastScrollY = y;
  }
  header.addEventListener('focusin', revealHeader);
  window.addEventListener('pageshow', revealHeader);

  function openDialog(dialog) {
    revealHeader();
    document.documentElement.classList.add('modal');
    dialog.showModal();
  }
  for (const dialog of [drawer,viewer]) {
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]')) {
        document.documentElement.classList.remove('modal');
        updatePosition();
      }
    });
  }
  drawer.addEventListener('click', e => {
    if (e.target === drawer && e.clientX < drawer.getBoundingClientRect().left) drawer.close();
  });
  function go(n, focus = false) {
    if (drawer.open) drawer.close();
    if (viewer.open) viewer.close();
    if (!drawer.open && !viewer.open) document.documentElement.classList.remove('modal');
    const sheet = currentPage(n);
    if (!sheet) return;
    loadSheet(sheet);
    if (focus) sheet.btn.focus({preventScroll:true});
    window.scrollTo({top: window.scrollY + sheet.node.getBoundingClientRect().top -
      header.offsetHeight, behavior: 'instant'});
    // Jumping from the table of contents should leave the controls visible.
    lastScrollY = Math.max(0, window.scrollY);
    revealHeader();
    updatePosition();
  }
  function jumpButton(container, c, label) {
    const btn = el('button', '', label);
    btn.dataset.page = c.first;
    btn.onclick = e => go(c.first, e.detail === 0);
    buttons.push(btn);
    container.append(btn);
    return btn;
  }
  function setupNavigation() {
    $('home').onclick = $('top').onclick = () => go(1);
    $('contents').onclick = () => {
      openDialog(drawer);
      const active = drawer.querySelector('[aria-current]');
      if (active) active.scrollIntoView({block:'nearest'});
    };
    $('magnifier').onclick = () => showPage(current);
    book.chapters.forEach((c, index) => {
      if (c.kind === 'intro') {
        jumpButton($('intro'), c, c.label);
        return;
      }
      const end = (book.chapters[index + 1]?.first || total + 1) - 1;
      const btn = jumpButton($(c.kind === 'project' ? 'projects' : 'contact'), c);
      if (c.thumbnail) {
        const img = el('img');
        img.alt = '';
        img.src = 'data:image/webp;base64,' + c.thumbnail;
        btn.append(img);
      }
      const label = el('span','label-pair');
      label.append(el('b','',c.label));
      if (c.sub) label.append(el('small','',c.sub));
      btn.append(label, el('span', 'page-range', fmt(c.first) + (end > c.first ? '–' + fmt(end) : '')));
    });
  }
  function linksFor(parent, n) {
    book.links.filter(item => item.page === n).forEach(item => {
      const link = el(item.to ? 'button' : 'a','spot');
      const [x,y,x2,y2] = item.box;
      link.setAttribute('aria-label', item.label);
      const detailBox = item.imageBox || item.arrowBox;
      if (detailBox) {
        // Align the moving icon or frame to the artwork inside a larger, fixed hit area.
        const [left, top, right, bottom] = detailBox;
        const detail = item.arrowBox
          ? $('arrow-template').content.firstElementChild.cloneNode(true)
          : el('span', 'thumbnail-outline');
        detail.setAttribute('aria-hidden', 'true');
        Object.assign(detail.style, {
          left: 100 * (left - x) / (x2 - x) + '%',
          top: 100 * (top - y) / (y2 - y) + '%',
          width: 100 * (right - left) / (x2 - x) + '%',
          height: 100 * (bottom - top) / (y2 - y) + '%'
        });
        link.classList.add(item.arrowBox ? 'live-link' : 'index-link');
        link.append(detail);
      } else {
        link.title = item.label;
      }
      Object.assign(link.style, {
        left: x / 19.2 + '%', top: y / 10.8 + '%', width: (x2-x) / 19.2 + '%', height: (y2-y) / 10.8 + '%'
      });
      if (item.to) link.onclick = e => go(item.to, e.detail === 0);
      else {
        link.href = item.email ? 'mailto:' + book.mail : item.url;
        if (!item.email) link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      parent.append(link);
    });
  }
  function setupPages() {
    const fragment = document.createDocumentFragment();
    book.pages.forEach((description,i) => {
      const n = i + 1;
      const node = el('figure','sheet'), btn = el('button','sheet-open'), image = el('img');
      node.setAttribute('aria-label', n + ' / ' + total);
      btn.setAttribute('aria-label', n + '쪽 확대 · ' + description);
      image.width = 1920;
      image.height = 1080;
      image.alt = description;
      image.decoding = 'async';
      image.loading = n === 1 ? 'eager' : 'lazy';
      image.draggable = false;
      btn.append(image);
      btn.addEventListener('click', e => {
        const r = btn.getBoundingClientRect();
        if (e.detail) showPage(n, (e.clientX-r.left)/r.width, (e.clientY-r.top)/r.height);
        else showPage(n);
      });
      node.append(btn);
      linksFor(node,n);
      const item = {n, node, btn, image, width:0, pending:0, near:false};
      sheets.push(item);
      fragment.append(node);
    });
    pages.append(fragment);
  }
  function requestImage(n, width) {
    const file = fmt(n) + '-' + width + '.bin';
    if (!queue.has(file)) {
      const task = read(file).then(async raw => {
        const url = URL.createObjectURL(new Blob([raw], {type:'image/webp'}));
        const probe = new Image();
        probe.src = url;
        try { await probe.decode(); } catch (error) { URL.revokeObjectURL(url); throw error; }
        return url;
      }).catch(error => { queue.delete(file); throw error; });
      queue.set(file,task);
    }
    return queue.get(file);
  }
  function bestSize() {
    const width = pages.clientWidth * (window.devicePixelRatio || 1);
    if (navigator.connection?.saveData || width <= 990) return 960;
    return width <= 2020 ? 1920 : 3200;
  }
  async function loadSheet(item, size = bestSize()) {
    if (item.width >= size || item.pending >= size) return;
    item.pending = size;
    item.node.querySelector('.retry-page')?.remove();
    try {
      const url = await requestImage(item.n, size);
      if (item.width < size) {
        item.image.src = url;
        item.width = size;
        item.image.classList.add('ready');
        item.node.querySelector('.retry-page')?.remove();
      }
    } catch {
      if (!item.width && item.pending === size) {
        const retry = el('button','retry-page','다시 불러오기');
        retry.onclick = () => loadSheet(item);
        item.node.append(retry);
      }
    } finally {
      if (item.pending === size) item.pending = 0;
    }
  }
  function observePages() {
    loadSheet(sheets[0]);
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          const item = sheets.find(s => s.node === entry.target);
          item.near = entry.isIntersecting;
          if (item.near) loadSheet(item);
        });
      },{rootMargin:'420px 0px'});
      sheets.forEach(s => observer.observe(s.node));
    }
  }
  function updatePosition() {
    if (!sheets.length || $('portfolio').hidden || viewer.open || drawer.open) return;
    // Use the untransformed height so the page number stays stable as the bar moves.
    const top = header.offsetHeight;
    const deck = pages.getBoundingClientRect(), h = deck.height / total;
    const pos = (top - deck.top) / h;
    const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    current = bottom ? total : clamp(1 + Math.floor(pos + Math.min(.46, (window.innerHeight-top)*.42/h)), 1, total);
    const match = chapter(current);
    $('count').firstElementChild.textContent = fmt(current);
    $('count').lastElementChild.textContent = fmt(total);
    $('count').setAttribute('aria-label', '전체 ' + total + '쪽 중 ' + current + '쪽');
    $('magnifier').title = current + '쪽 확대';
    buttons.forEach(b => {
      if (Number(b.dataset.page) === match.first) b.setAttribute('aria-current','location');
      else b.removeAttribute('aria-current');
    });
    const ratio = window.scrollY / Math.max(1,document.documentElement.scrollHeight - window.innerHeight);
    $('progress').style.transform = 'scaleX(' + clamp((1 + ratio*(total-1))/total, 0, 1) + ')';
    if (!observer) {
      sheets.forEach(s => {
        s.near = s.n > pos - 2 && s.n < pos + window.innerHeight/h + 3;
        if (s.near) loadSheet(s);
      });
    }
  }
  window.addEventListener('scroll', () => {
    trackHeader();
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; updatePosition(); });
  }, {passive:true});

  // Zoom uses the fitted page as 100%. Pan and pinch share the same focal point.
  const view = {n:0, seq:0, x:0, y:0, w:0, h:0, z:1, pointers:new Map()};
  function redraw() {
    const v = view, w = stage.clientWidth, h = stage.clientHeight;
    const dx = w - v.w*v.z, dy = h - v.h*v.z;
    v.x = dx >= 0 ? dx/2 : clamp(v.x, dx, 0);
    v.y = dy >= 0 ? dy/2 : clamp(v.y, dy, 0);
    slide.style.transform = 'translate3d(' + v.x + 'px,' + v.y + 'px,0) scale(' + v.z + ')';
    slide.style.setProperty('--index-stroke', (2 / v.z) + 'px');
    $('ratio').textContent = Math.round(v.z * 100) + '%';
    $('out').disabled = v.z <= 1;
    $('in').disabled = v.z >= 8;
  }
  function layoutZoom(z, fx = .5, fy = .5) {
    const v = view, w = stage.clientWidth, h = stage.clientHeight;
    v.w = Math.min(w, h * 16/9);
    v.h = v.w * 9/16;
    v.z = clamp(z,1,8);
    v.x = w/2 - fx * v.w * v.z;
    v.y = h/2 - fy * v.h * v.z;
    slide.style.width = v.w + 'px';
    slide.style.height = v.h + 'px';
    redraw();
  }
  function zoom(z, x = stage.clientWidth/2, y = stage.clientHeight/2) {
    const v = view;
    z = clamp(z,1,8);
    v.x = x - (x-v.x) * z/v.z;
    v.y = y - (y-v.y) * z/v.z;
    v.z = z;
    redraw();
  }
  async function displayLarge(n) {
    const ticket = ++view.seq;
    $('retry-large').hidden = true;
    try {
      const url = await requestImage(n,3200);
      if (view.seq !== ticket || !viewer.open) return;
      large.src = url;
    } catch {
      if (view.seq === ticket) $('retry-large').hidden = false;
    }
  }
  function showPage(n, fx = .5, fy = .5, fit = false) {
    if (!currentPage(n)) return;
    view.n = n;
    view.pointers.clear();
    const sheet = currentPage(n);
    if (!viewer.open) openDialog(viewer);
    $('view-name').textContent = chapter(n).label;
    $('view-number').textContent = fmt(n) + ' / ' + total;
    $('prev').disabled = n === 1;
    $('next').disabled = n === total;
    $('view-links').replaceChildren();
    linksFor($('view-links'), n);
    large.alt = book.pages[n-1];
    if (sheet.width) large.src = sheet.image.src;
    else large.removeAttribute('src');
    const fitted = Math.min(stage.clientWidth,stage.clientHeight*16/9);
    layoutZoom(fit ? 1 : clamp(1380 / fitted, 1.65, 3.6), fx, fy);
    displayLarge(n);
  }
  function turn(delta) {
    const n = view.n + delta;
    if (currentPage(n)) showPage(n, .5, .5, true);
  }
  $('next').onclick = () => turn(1);
  $('prev').onclick = () => turn(-1);
  $('out').onclick = () => zoom(view.z/1.4);
  $('in').onclick = () => zoom(view.z*1.4);
  $('reset').onclick = () => layoutZoom(1);
  $('retry-large').onclick = () => displayLarge(view.n);
  viewer.addEventListener('close', () => {
    view.seq++;
    view.pointers.clear();
    large.removeAttribute('src');
    $('view-links').replaceChildren();
    if (view.n !== current && !view.jump) go(view.n);
    view.jump = false;
  });
  $('view-links').addEventListener('click', e => {
    if (e.target.closest('button')) view.jump = true;
  },true);
  const point = e => {
    const r = stage.getBoundingClientRect();
    return {x:e.clientX-r.left, y:e.clientY-r.top};
  };
  function measure() {
    const [a,b] = view.pointers.values();
    if (!b) return {...a, span:0};
    return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, span:Math.hypot(a.x-b.x,a.y-b.y)};
  }
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button,a') || view.pointers.size > 1) return;
    stage.setPointerCapture(e.pointerId);
    view.pointers.set(e.pointerId,point(e));
    stage.classList.add('dragging');
  });
  stage.addEventListener('pointermove', e => {
    if (!view.pointers.has(e.pointerId)) return;
    const before = measure();
    view.pointers.set(e.pointerId,point(e));
    const after = measure();
    view.x += after.x-before.x;
    view.y += after.y-before.y;
    if (before.span > 0) zoom(view.z * after.span/before.span, after.x, after.y);
    else redraw();
  });
  function release(e) {
    view.pointers.delete(e.pointerId);
    if (!view.pointers.size) stage.classList.remove('dragging');
  }
  for (const ev of ['pointerup','pointercancel','lostpointercapture']) stage.addEventListener(ev, release);
  stage.addEventListener('dblclick', e => {
    if (e.target.closest('button,a')) return;
    const p = point(e);
    zoom(view.z > 1.05 ? 1 : 2.5, p.x, p.y);
  });
  stage.addEventListener('wheel', e => {
    e.preventDefault();
    const p = point(e);
    if (e.ctrlKey || e.metaKey) zoom(view.z * Math.exp(-e.deltaY*.012), p.x, p.y);
    else { view.x -= e.deltaX; view.y -= e.deltaY; redraw(); }
  }, {passive:false});
  document.addEventListener('keydown', e => {
    if (!book || e.metaKey || e.ctrlKey || e.altKey || drawer.open) return;
    if (viewer.open) {
      switch (e.key) {
        case '+': case '=': zoom(view.z*1.4); break;
        case '-': zoom(view.z/1.4); break;
        case '0': layoutZoom(1); break;
        case 'ArrowRight': case 'PageDown': turn(1); break;
        case 'ArrowLeft': case 'PageUp': turn(-1); break;
        default: return;
      }
    } else {
      switch (e.key) {
        case 'ArrowRight': go(Math.min(total,current+1)); break;
        case 'ArrowLeft': go(Math.max(1,current-1)); break;
        default: return;
      }
    }
    e.preventDefault();
  });
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (!book || !sheets.length) return;
    if (viewer.open) layoutZoom(view.z);
    if (lastWidth !== window.innerWidth && !viewer.open) {
      const n = current;
      lastWidth = window.innerWidth;
      go(n);
      sheets.filter(item => item.near).forEach(item => loadSheet(item));
    } else updatePosition();
  });
  start();
})();
