(() => {
  const $ = (selector) => document.querySelector(selector);
  const root = $('#app');
  const locations = [
    ['Yap Seng Klang', 'Klang HQ'],
    ['Yap Seng Cheras', 'Cheras'],
    ['Yap Seng Johor', 'Nusa Bestari'],
    ['Yap Seng Johor', 'Austin Crest'],
    ['Yap Seng Permas', 'Permas Avenue'],
  ];
  const labels = {
    Individual_Items: 'Individual items',
    Products: 'Products',
    Users: 'Team access',
    Delivery_Orders: 'Deliveries',
    Stock_Movements: 'Movement history',
    Inventory_Summary: 'Branch stock',
  };

  let token = sessionStorage.getItem('ysg-token') || '';
  let user = null;
  let current = 'Individual_Items';
  let notice = '';
  let noticeType = 'success';
  let renderSequence = 0;
  let receiptState = { delivery: null, photoDataUrl: '', scanned: [], transactionId: '', message: '', messageType: 'success' };
  let scannerControls = null;
  let scannerReader = null;
  let barcodeScannerLoader = null;

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const value = (row, ...keys) => {
    for (const key of keys) if (row?.[key] !== undefined && row[key] !== '') return row[key];
    return '';
  };
  const locationText = (company, branch) => [company, branch].filter(Boolean).join(' / ') || '—';
  const isAdmin = () => user?.role === 'Admin';
  const canManageStock = () => ['Admin', 'Branch Manager'].includes(user?.role);

  async function api(action, data = {}) {
    const url = window.APP_CONFIG?.API_URL;
    if (!url) throw Error('Set API_URL in config.js to the deployed Apps Script Web App URL.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), action === 'receiveDelivery' ? 60000 : 30000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token, ...data }),
        signal: controller.signal,
      });
      let result;
      try { result = await response.json(); } catch { throw Error('The API returned an unreadable response. Try again.'); }
      if (!response.ok || result.ok === false) throw Error(result.error || `Request failed (${response.status}). Try again.`);
      return result;
    } catch (error) {
      if (error.name === 'AbortError') throw Error('The inventory server took too long to respond. Check your connection and try again.');
      if (error instanceof TypeError || /Load failed|Failed to fetch/i.test(error.message || '')) {
        throw Error('Could not reach the inventory server. Check your connection and try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function showLogin() {
    root.innerHTML = `
      <main class="login-wrap">
        <section class="panel login" aria-labelledby="login-title">
          <div class="login-mark" aria-hidden="true">YS</div>
          <h1 id="login-title">Yap Seng Inventory</h1>
          <p class="muted">Sign in with your employee account.</p>
          ${notice ? `<div class="notice ${noticeType}" role="alert">${esc(notice)}</div>` : ''}
          <form id="login-form" class="form-stack">
            <label for="login-username">Username</label>
            <input id="login-username" name="username" autocomplete="username" required>
            <label for="login-password">Password</label>
            <input id="login-password" name="password" type="password" autocomplete="current-password" required>
            <button class="primary-action" type="submit">Sign in</button>
          </form>
          <p class="login-help">Need an account? Ask your administrator to register you for a branch.</p>
        </section>
      </main>`;

    $('#login-form').onsubmit = async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const submit = event.currentTarget.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Signing in…';
      try {
        const result = await api('login', { username: form.get('username'), password: form.get('password') });
        token = result.token;
        user = result.user;
        sessionStorage.setItem('ysg-token', token);
        notice = '';
        await render();
      } catch (error) {
        notice = error.message;
        noticeType = 'error';
        showLogin();
      }
    };
  }

  async function render() {
    const renderId = ++renderSequence;
    stopReceiptCamera();
    if (!token) return showLogin();
    try {
      if (!user) user = (await api('me')).user;
      if (renderId !== renderSequence) return;
      const tabs = ['Individual_Items', 'Delivery_Orders', 'Stock_Movements', 'Inventory_Summary'];
      if (isAdmin()) tabs.splice(1, 0, 'Products', 'Users');
      root.innerHTML = `
        <div class="shell">
          <header class="topbar">
            <div class="identity">
              <div class="brand-mark" aria-hidden="true">YS</div>
              <div>
                <div class="brand">Yap Seng Inventory</div>
                <div class="identity-detail">${esc(user.displayName)} <span>·</span> ${esc(user.company)} / ${esc(user.branch)}</div>
              </div>
            </div>
            <div class="account-actions">
              <span class="role-chip">${esc(user.role)}</span>
              <button class="secondary" id="logout" type="button">Log out</button>
            </div>
          </header>
          ${notice ? `<div class="notice ${noticeType}" role="status">${esc(notice)}</div>` : ''}
          <nav class="tabs" aria-label="Inventory sections">
            ${tabs.map((tab) => `<button type="button" data-tab="${tab}" class="tab ${current === tab ? 'active' : ''}" aria-current="${current === tab ? 'page' : 'false'}">${labels[tab]}</button>`).join('')}
          </nav>
          <main id="content" class="panel content-panel" aria-live="polite"></main>
        </div>`;

      root.querySelector('#logout')?.addEventListener('click', async () => {
        try { await api('logout'); } catch { /* The local session still needs to be cleared. */ }
        token = '';
        user = null;
        sessionStorage.removeItem('ysg-token');
        notice = '';
        showLogin();
      });
      root.querySelectorAll('[data-tab]').forEach((button) => {
        button.onclick = () => {
          current = button.dataset.tab;
          notice = '';
          render();
        };
      });
      await loadContent(renderId);
    } catch (error) {
      if (renderId !== renderSequence) return;
      token = '';
      user = null;
      sessionStorage.removeItem('ysg-token');
      notice = error.message;
      noticeType = 'error';
      showLogin();
    }
  }

  function locationOptions(selectedCompany, selectedBranch) {
    return locations.map(([company, branch]) => {
      const selected = company === selectedCompany && branch === selectedBranch ? 'selected' : '';
      return `<option value="${esc(`${company}|${branch}`)}" ${selected}>${esc(company)} / ${esc(branch)}</option>`;
    }).join('');
  }

  function locationControl(name, selectedCompany, selectedBranch) {
    if (!isAdmin()) {
      return `<input type="hidden" name="${name}" value="${esc(`${user.company}|${user.branch}`)}"><div class="locked-location">${esc(user.company)} / ${esc(user.branch)} <span>Assigned branch</span></div>`;
    }
    return `<select name="${name}" required>${locationOptions(selectedCompany, selectedBranch)}</select>`;
  }

  function formField(label, name, options = {}) {
    const id = `field-${name}`;
    const type = options.type || 'text';
    const required = options.required ? 'required' : '';
    const minLength = options.minLength ? `minlength="${options.minLength}"` : '';
    const input = options.select
      ? `<select id="${id}" name="${name}" ${required}>${options.select.map((option) => `<option value="${esc(option.value)}">${esc(option.label)}</option>`).join('')}</select>`
      : `<input id="${id}" name="${name}" type="${type}" ${required} ${minLength} ${options.autocomplete ? `autocomplete="${options.autocomplete}"` : ''} ${options.placeholder ? `placeholder="${esc(options.placeholder)}"` : ''}>`;
    return `<div class="form-field"><label for="${id}">${esc(label)}</label>${input}</div>`;
  }

  function itemTable(items, products) {
    const names = new Map(products.map((product) => [String(value(product, 'productId', 'Product_ID')), value(product, 'name', 'Product_Name') || 'Unknown product']));
    return {
      columns: ['Item ID', 'Product', 'Barcode', 'Status', 'Location'],
      rows: items.map((item) => [
        value(item, 'itemId', 'Item_ID'),
        names.get(String(value(item, 'productId', 'Product_ID'))) || String(value(item, 'productId', 'Product_ID')),
        value(item, 'barcode', 'Barcode'),
        value(item, 'status', 'Status'),
        locationText(value(item, 'company', 'Company'), value(item, 'branch', 'Current_Location')),
      ]),
    };
  }

  function tableMarkup(columns, rows, emptyText) {
    if (!rows.length) return `<div class="empty-state"><h3>No records yet</h3><p>${esc(emptyText)}</p></div>`;
    return `<div class="table-wrap"><table><thead><tr>${columns.map((column) => `<th scope="col">${esc(column)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell, index) => `<td>${cellMarkup(cell, columns[index])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function cellMarkup(cell, column) {
    if (cell && typeof cell === 'object' && cell.type === 'receipt-photo') {
      return `<button class="secondary-action small-action" type="button" data-photo-do="${esc(cell.deliveryId)}">View photo</button>`;
    }
    const text = String(cell ?? '—');
    if (column === 'Status' || column === 'Account') {
      const tone = text.toLowerCase().replace(/[^a-z]+/g, '-');
      return `<span class="status-chip status-${esc(tone)}">${esc(text)}</span>`;
    }
    if (column === 'Item ID' || column === 'Barcode' || column === 'Delivery ID') return `<span class="key-value">${esc(text)}</span>`;
    return esc(text || '—');
  }

  function productTable(items) {
    return {
      columns: ['Product', 'Category', 'Unit', 'Listed quantity', 'Sharing'],
      rows: items.map((item) => [
        value(item, 'name', 'Product_Name'),
        value(item, 'category', 'Category') || 'Normal Stock',
        value(item, 'unit', 'Unit') || '—',
        value(item, 'listedQuantity', 'Listed_Quantity') || '—',
        value(item, 'shareScope', 'Share_Scope') || (String(value(item, 'category', 'Category')).toLowerCase() === 'kl order' ? 'GLOBAL' : 'BRANCH'),
      ]),
    };
  }

  function summaryTable(items, products) {
    const names = new Map(products.map((product) => [String(value(product, 'productId', 'Product_ID')), value(product, 'name', 'Product_Name') || 'Unknown product']));
    return {
      columns: ['Product', 'Branch', 'Available', 'In transit', 'Used', 'Updated'],
      rows: items.map((item) => [
        names.get(String(value(item, 'productId', 'Product_ID'))) || String(value(item, 'productId', 'Product_ID')),
        locationText(item.company, item.branch),
        item.available ?? 0,
        item.inTransit ?? 0,
        item.used ?? 0,
        item.updatedAt || '—',
      ]),
    };
  }

  function deliveryTable(items) {
    return {
      columns: ['Delivery ID', 'Status', 'From', 'To', 'Created', 'Receipt proof'],
      rows: items.map((item) => [
        value(item, 'deliveryId', 'DO_ID'),
        value(item, 'status', 'Status'),
        locationText(value(item, 'fromCompany'), value(item, 'fromBranch')) || value(item, 'From_Location'),
        locationText(value(item, 'toCompany'), value(item, 'toBranch')) || value(item, 'To_Location'),
        value(item, 'createdAt', 'Created_At'),
        value(item, 'receiptPhotoFileId') ? { type: 'receipt-photo', deliveryId: value(item, 'deliveryId', 'DO_ID') } : 'No photo',
      ]),
    };
  }

  function receiveLookupMarkup() {
    return `<form class="receive-lookup form-stack" id="receive-lookup">
      <label for="receive-delivery-id">Delivery Order ID</label>
      <div class="scan-row"><input id="receive-delivery-id" name="deliveryId" autocomplete="off" required placeholder="Scan or enter DO ID"><button class="secondary-action" type="submit">Open DO</button></div>
    </form><div id="receive-workspace"></div>`;
  }

  function bindReceiptPhotoButtons() {
    document.querySelectorAll('[data-photo-do]').forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          const result = await api('getDeliveryPhoto', { deliveryId: button.dataset.photoDo });
          showReceiptPhoto(result.dataUrl);
        } catch (error) {
          notice = error.message;
          noticeType = 'error';
          await render();
        } finally {
          button.disabled = false;
        }
      };
    });
  }

  function showReceiptPhoto(dataUrl) {
    const overlay = document.createElement('div');
    overlay.className = 'receipt-photo-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Delivery receipt photo');
    overlay.innerHTML = `<div class="receipt-photo-card"><button class="secondary-action small-action receipt-photo-close" type="button">Close</button><img alt="Delivery receipt proof" src="${esc(dataUrl)}"></div>`;
    const close = () => overlay.remove();
    overlay.onclick = (event) => { if (event.target === overlay) close(); };
    overlay.querySelector('.receipt-photo-close').onclick = close;
    document.body.append(overlay);
  }

  function loadBarcodeScanner() {
    if (window.ZXingBrowser?.BrowserMultiFormatReader) return Promise.resolve(window.ZXingBrowser);
    if (barcodeScannerLoader) return barcodeScannerLoader;
    barcodeScannerLoader = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/@zxing/browser@0.2.1/umd/zxing-browser.min.js';
      script.async = true;
      script.onload = () => window.ZXingBrowser?.BrowserMultiFormatReader
        ? resolve(window.ZXingBrowser)
        : reject(new Error('Camera barcode reader could not start. Use the barcode input below.'));
      script.onerror = () => reject(new Error('Camera barcode reader could not load. Check your connection or use the barcode input below.'));
      document.head.append(script);
    }).catch((error) => { barcodeScannerLoader = null; throw error; });
    return barcodeScannerLoader;
  }

  function stopReceiptCamera() {
    try { scannerControls?.stop?.(); } catch { /* The camera may already be stopped. */ }
    const video = $('#receipt-video');
    video?.srcObject?.getTracks?.().forEach((track) => track.stop());
    scannerControls = null;
    scannerReader = null;
    const panel = $('#receipt-camera-panel');
    if (panel) panel.hidden = true;
  }

  function updateReceiptProgress() {
    if (!receiptState.delivery) return;
    const total = receiptState.delivery.items.length;
    const count = receiptState.scanned.length;
    const counter = $('#receipt-count');
    const confirm = $('#confirm-receipt');
    if (counter) counter.textContent = `${count} of ${total} items scanned`;
    if (confirm) confirm.disabled = !receiptState.photoDataUrl || count !== total;
    const list = $('#receipt-scan-list');
    if (list) {
      const byBarcode = new Map(receiptState.delivery.items.map((item) => [String(item.barcode), item]));
      list.innerHTML = receiptState.scanned.map((barcode) => {
        const item = byBarcode.get(barcode);
        return `<li><span>${esc(item?.productName || 'Item')} <span class="key-value">${esc(barcode)}</span></span><button type="button" class="text-action" data-remove-receipt-barcode="${esc(barcode)}" aria-label="Remove ${esc(barcode)}">Remove</button></li>`;
      }).join('');
      list.querySelectorAll('[data-remove-receipt-barcode]').forEach((button) => {
        button.onclick = () => {
          receiptState.scanned = receiptState.scanned.filter((barcode) => barcode !== button.dataset.removeReceiptBarcode);
          receiptState.message = '';
          updateReceiptProgress();
        };
      });
    }
    const message = $('#receipt-message');
    if (message) {
      message.className = receiptState.message ? `notice ${receiptState.messageType}` : 'receipt-message';
      message.textContent = receiptState.message;
    }
  }

  function recordReceiptBarcode(rawValue) {
    const barcode = String(rawValue || '').trim();
    if (!barcode || !receiptState.delivery) return;
    const item = receiptState.delivery.items.find((entry) => String(entry.barcode) === barcode);
    if (!item) {
      receiptState.message = 'This barcode is not on this Delivery Order.';
      receiptState.messageType = 'error';
      updateReceiptProgress();
      return;
    }
    if (receiptState.scanned.includes(barcode)) {
      receiptState.message = 'This item has already been scanned.';
      receiptState.messageType = 'error';
      updateReceiptProgress();
      return;
    }
    receiptState.scanned.push(barcode);
    receiptState.message = `${item.productName} scanned.`;
    receiptState.messageType = 'success';
    updateReceiptProgress();
    if (receiptState.scanned.length === receiptState.delivery.items.length) stopReceiptCamera();
  }

  function compressReceiptPhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !String(file.type || '').startsWith('image/')) return reject(new Error('Choose a photo of the received delivery.'));
      if (file.size > 15000000) return reject(new Error('Photo is too large. Retake it with the camera.'));
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(url);
          if (!blob) return reject(new Error('The photo could not be prepared. Please retake it.'));
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('The photo could not be read. Please retake it.'));
          reader.readAsDataURL(blob);
        }, 'image/jpeg', 0.76);
      };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The photo could not be opened. Please retake it.')); };
      image.src = url;
    });
  }

  function updateReceiptWorkspace() {
    const host = $('#receive-workspace');
    if (!host) return;
    stopReceiptCamera();
    if (!receiptState.delivery) { host.innerHTML = ''; return; }
    const delivery = receiptState.delivery;
    host.innerHTML = `<section class="receive-workspace" aria-labelledby="receive-workspace-title">
      <div class="receive-summary"><h4 id="receive-workspace-title">DO ${esc(delivery.deliveryId)}</h4><p>${esc(locationText(delivery.fromCompany, delivery.fromBranch))} <span aria-hidden="true">→</span> ${esc(locationText(delivery.toCompany, delivery.toBranch))}</p></div>
      <label class="photo-label" for="receipt-photo">Receipt photo <span>Required</span></label>
      <input id="receipt-photo" type="file" accept="image/*" capture="environment" aria-describedby="receipt-photo-help">
      <p class="field-help" id="receipt-photo-help">Take one clear photo of the delivered items. The app saves it with this DO.</p>
      ${receiptState.photoDataUrl ? `<img class="receipt-photo-preview" alt="Receipt photo preview" src="${esc(receiptState.photoDataUrl)}">` : ''}
      <div class="receipt-scan-head"><div><h4>Scan item barcodes</h4><p class="muted">Scan every item listed on this DO.</p></div><span class="scan-count" id="receipt-count"></span></div>
      <button class="secondary-action camera-action" id="start-receipt-camera" type="button">Open camera scanner</button>
      <div class="receipt-camera-panel" id="receipt-camera-panel" hidden><video id="receipt-video" playsinline muted></video><button class="secondary-action small-action" id="stop-receipt-camera" type="button">Stop camera</button></div>
      <div class="manual-scan"><label for="manual-receipt-barcode">Barcode</label><div class="scan-row"><input id="manual-receipt-barcode" autocomplete="off" placeholder="Manual entry or scanner"><button class="secondary-action" id="add-receipt-barcode" type="button">Add</button></div></div>
      <ul class="receipt-scan-list" id="receipt-scan-list" aria-live="polite"></ul>
      <div id="receipt-message" class="receipt-message" role="status"></div>
      <button class="primary-action" id="confirm-receipt" type="button">Confirm received</button>
    </section>`;

    const photoInput = $('#receipt-photo');
    photoInput.onchange = async () => {
      const file = photoInput.files?.[0];
      if (!file) return;
      receiptState.message = 'Preparing photo…';
      receiptState.messageType = 'success';
      updateReceiptProgress();
      try {
        receiptState.photoDataUrl = await compressReceiptPhoto(file);
        receiptState.message = 'Receipt photo ready.';
        receiptState.messageType = 'success';
        host.querySelectorAll('.receipt-photo-preview').forEach((preview) => preview.remove());
        const preview = document.createElement('img');
        preview.className = 'receipt-photo-preview';
        preview.alt = 'Receipt photo preview';
        preview.src = receiptState.photoDataUrl;
        $('#receipt-photo-help').after(preview);
      } catch (error) {
        receiptState.photoDataUrl = '';
        receiptState.message = error.message;
        receiptState.messageType = 'error';
        host.querySelectorAll('.receipt-photo-preview').forEach((preview) => preview.remove());
      }
      updateReceiptProgress();
    };
    $('#start-receipt-camera').onclick = async () => {
      const button = $('#start-receipt-camera');
      button.disabled = true;
      const panel = $('#receipt-camera-panel');
      panel.hidden = false;
      try {
        const ZXingBrowser = await loadBarcodeScanner();
        scannerReader = new ZXingBrowser.BrowserMultiFormatReader();
        scannerControls = await scannerReader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
          $('#receipt-video'),
          (result) => { if (result) recordReceiptBarcode(result.getText?.() || result.text); },
        );
        receiptState.message = 'Point the camera at each item barcode.';
        receiptState.messageType = 'success';
      } catch (error) {
        panel.hidden = true;
        receiptState.message = error.name === 'NotAllowedError'
          ? 'Allow camera access in Safari to scan barcodes.'
          : error.name === 'NotFoundError'
            ? 'No camera was found. Use manual barcode entry.'
            : error.message || 'Camera scanner could not start. Use manual barcode entry.';
        receiptState.messageType = 'error';
      } finally {
        button.disabled = false;
        updateReceiptProgress();
      }
    };
    $('#stop-receipt-camera').onclick = stopReceiptCamera;
    const manualInput = $('#manual-receipt-barcode');
    const addManualBarcode = () => {
      recordReceiptBarcode(manualInput.value);
      manualInput.value = '';
      manualInput.focus();
    };
    $('#add-receipt-barcode').onclick = addManualBarcode;
    manualInput.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); addManualBarcode(); } };
    $('#confirm-receipt').onclick = async () => {
      if (!receiptState.photoDataUrl) {
        receiptState.message = 'Take the required receipt photo before confirming.';
        receiptState.messageType = 'error';
        updateReceiptProgress();
        return;
      }
      if (receiptState.scanned.length !== delivery.items.length) {
        receiptState.message = 'Scan every item on this DO before confirming.';
        receiptState.messageType = 'error';
        updateReceiptProgress();
        return;
      }
      const button = $('#confirm-receipt');
      button.disabled = true;
      button.textContent = 'Saving receipt…';
      try {
        await api('receiveDelivery', {
          deliveryId: delivery.deliveryId,
          barcodes: receiptState.scanned.slice(),
          photoDataUrl: receiptState.photoDataUrl,
          transactionId: receiptState.transactionId,
        });
        receiptState = { delivery: null, photoDataUrl: '', scanned: [], transactionId: '', message: '', messageType: 'success' };
        notice = 'Delivery received. Scanned items are now assigned to this branch.';
        noticeType = 'success';
        await render();
      } catch (error) {
        receiptState.message = error.message;
        receiptState.messageType = 'error';
        updateReceiptProgress();
        button.disabled = false;
        button.textContent = 'Confirm received';
      }
    };
    updateReceiptProgress();
  }

  function userTable(items) {
    return {
      columns: ['Name', 'Username', 'Role', 'Company', 'Branch', 'Account'],
      rows: items.map((item) => [item.displayName, item.username, item.role, item.company, item.branch, item.active === false ? 'Inactive' : 'Active']),
    };
  }

  function movementTable(items, products, inventoryItems) {
    const names = new Map(products.map((product) => [String(value(product, 'productId', 'Product_ID')), value(product, 'name', 'Product_Name') || 'Unknown product']));
    const productByItem = new Map(inventoryItems.map((item) => [String(value(item, 'itemId', 'Item_ID')), String(value(item, 'productId', 'Product_ID'))]));
    return {
      columns: ['Product', 'Barcode', 'Action', 'From', 'To', 'Reason', 'Time'],
      rows: items.map((item) => [
        names.get(productByItem.get(String(value(item, 'itemId', 'Item_ID'))) || '') || value(item, 'itemId', 'Item_ID') || 'Inventory item',
        value(item, 'barcode', 'Barcode'),
        value(item, 'type', 'Action'),
        locationText(value(item, 'fromCompany'), value(item, 'fromBranch')),
        locationText(value(item, 'toCompany'), value(item, 'toBranch')),
        value(item, 'reason', 'Reason'),
        value(item, 'timestamp', 'Timestamp'),
      ]),
    };
  }

  async function loadContent(renderId = renderSequence) {
    const content = root.querySelector('#content');
    if (!content || renderId !== renderSequence) return;
    content.innerHTML = `<div class="loading-state"><span class="loading-dot"></span>Loading ${esc(labels[current].toLowerCase())}…</div>`;
    try {
      const result = await api('list', { entity: current });
      if (renderId !== renderSequence) return;
      const items = result.items || [];
      const productsResult = ['Individual_Items', 'Inventory_Summary', 'Stock_Movements'].includes(current)
        ? await api('list', { entity: 'Products' }) : { items: [] };
      if (renderId !== renderSequence) return;
      const products = productsResult.items || [];
      const inventoryResult = current === 'Stock_Movements'
        ? await api('list', { entity: 'Individual_Items' }) : { items: [] };
      if (renderId !== renderSequence) return;
      const productOptions = products.map((product) => {
        const id = value(product, 'productId', 'Product_ID');
        const name = value(product, 'name', 'Product_Name');
        const category = value(product, 'category', 'Category');
        return `<option value="${esc(id)}">${esc(name)}${category ? ` · ${esc(category)}` : ''}</option>`;
      }).join('');
      const manager = canManageStock();
      let tools = '';
      let table;
      let emptyText = 'Records will appear here as your branch uses the inventory system.';

      if (current === 'Individual_Items') {
        tools = `
          <div class="scan-row">
            <div class="form-field scan-field"><label for="barcode">Scan barcode to mark an item used</label><input id="barcode" placeholder="Scan or enter barcode" autocomplete="off"></div>
            <button class="primary-action" id="scan" type="button">Mark used</button>
          </div>
          <p class="scope-note">Showing ${isAdmin() ? 'all branch stock' : 'your branch stock and shared KL Order stock'}.</p>`;
        if (manager) {
          tools += `
            <div class="section-heading"><h3>Register stock</h3><p>Add an item with its own barcode. Your assigned branch is applied automatically.</p></div>
            <div class="form-grid">
              <form class="form-card form-stack" id="new-item">
                <h3>Add individual item</h3>
                ${formField('Barcode', 'barcode', { required: true, placeholder: 'Unique barcode' })}
                <div class="form-field"><label for="field-productId">Product</label><select id="field-productId" name="productId" required><option value="">Select a product</option>${productOptions}</select></div>
                ${isAdmin() ? `<div class="form-field"><label for="field-location">Location</label><select id="field-location" name="location" required>${locationOptions(user.company, user.branch)}</select></div>` : locationControl('location', user.company, user.branch)}
                <button class="primary-action" type="submit">Add item</button>
              </form>
              <form class="form-card form-stack" id="adjust-item">
                <h3>Adjust item status</h3>
                ${formField('Item ID', 'itemId', { required: true })}
                ${formField('New status', 'newStatus', { select: [{ value: 'AVAILABLE', label: 'Available' }, { value: 'USED', label: 'Used' }] })}
                ${formField('Reason', 'reason', { required: true, placeholder: 'Why is this status changing?' })}
                <button class="secondary-action" type="submit">Save adjustment</button>
              </form>
            </div>`;
        }
        table = itemTable(items, products);
        emptyText = 'No stock is registered for this view yet. Use the barcode scanner or add an item if you manage stock.';
      } else if (current === 'Products') {
        tools = `
          <div class="section-heading"><h3>Product catalogue</h3><p>Only KL Order catalogue stock is shared across branches. Other stock stays with its assigned branch.</p></div>
          <form class="form-card form-grid form-stack" id="new-product">
            <h3>Add product</h3>
            ${formField('Product name', 'name', { required: true })}
            ${formField('Category', 'category', { select: [{ value: 'Normal Stock', label: 'Normal Stock' }, { value: 'KL Order', label: 'KL Order' }, { value: '99货', label: '99货' }, { value: 'Tea', label: 'Tea' }, { value: 'Required Order', label: 'Required Order' }] })}
            ${formField('Unit', 'unit', { placeholder: 'box, ctn, pkt…' })}
            ${formField('Listed quantity', 'listedQuantity', { placeholder: 'Optional; does not change on-hand stock' })}
            ${formField('Description', 'description')}
            <button class="primary-action" type="submit">Create product</button>
          </form>`;
        table = productTable(items);
        emptyText = 'Add products to the catalogue. They will be available to assign to branch stock.';
      } else if (current === 'Users') {
        tools = `
          <div class="section-heading"><h3>Branch supervisor accounts</h3><p>Choose Branch Manager and assign one of the five locations. Passwords are stored as salted hashes.</p></div>
          <form class="form-card form-grid form-stack" id="new-user">
            <h3>Register employee</h3>
            ${formField('Username', 'username', { required: true, autocomplete: 'username', placeholder: 'letters, numbers, dots, underscores or hyphens' })}
            ${formField('Display name', 'displayName', { required: true })}
            ${formField('Initial password', 'password', { required: true, minLength: 12, type: 'password', autocomplete: 'new-password' })}
            ${formField('Role', 'role', { select: [{ value: 'Branch Manager', label: 'Branch Manager' }, { value: 'Staff', label: 'Staff' }, { value: 'Admin', label: 'Admin' }] })}
            <div class="form-field"><label for="field-location">Assigned location</label><select id="field-location" name="location" required>${locationOptions(user.company, user.branch)}</select></div>
            <button class="primary-action" type="submit">Create account</button>
          </form>`;
        table = userTable(items);
        emptyText = 'No employee accounts have been registered yet.';
      } else if (current === 'Delivery_Orders') {
        if (manager) {
          tools += `
            <div class="section-heading"><h3>Move shared KL Order stock</h3><p>Only KL Order items may move between branches. Receiving branch staff must confirm delivery.</p></div>
            <div class="form-grid">
              <form class="form-card form-stack" id="delivery">
                <h3>Create delivery</h3>
                ${formField('Item IDs, comma separated', 'itemIds', { required: true })}
                <div class="form-field"><label for="field-delivery-location">Destination</label><select id="field-delivery-location" name="location" required>${locationOptions(user.company, user.branch)}</select></div>
                <button class="primary-action" type="submit">Send items</button>
              </form>
              <section class="receive-panel">
                <h3>Receive delivery</h3>
                <p class="muted">Open the DO, take one photo, scan the items, then confirm once.</p>
                ${receiveLookupMarkup()}
              </section>
            </div>`;
        } else {
          tools = `<div class="section-heading"><h3>Receive delivery</h3><p>Open the DO addressed to your branch, take one photo, scan the items, then confirm once.</p></div>${receiveLookupMarkup()}`;
        }
        table = deliveryTable(items);
        emptyText = 'No deliveries are listed for your branch or shared KL Order stock.';
      } else if (current === 'Inventory_Summary') {
        tools = `<div class="section-heading"><h3>Stock by product</h3><p>Branch stock stays separate. KL Order balances include every location.</p></div>`;
        table = summaryTable(items, products);
        emptyText = 'No itemized stock has been registered yet. Listed quantities in the product catalogue are not on-hand stock.';
      } else {
        table = movementTable(items, products, inventoryResult.items || []);
        emptyText = 'No stock movements have been recorded for this branch.';
      }

      content.innerHTML = `
        <div class="content-heading"><div><h1>${esc(labels[current])}</h1><p>${esc(user.company)} / ${esc(user.branch)}</p></div><button class="secondary-action small-action" id="refresh" type="button">Refresh</button></div>
        ${tools}
        ${tableMarkup(table.columns, table.rows, emptyText)}`;
      content.querySelector('#refresh')?.addEventListener('click', () => loadContent(renderId));
      bindForms();
      updateReceiptWorkspace();
      bindReceiptPhotoButtons();
    } catch (error) {
      if (renderId !== renderSequence) return;
      content.innerHTML = `<div class="notice error" role="alert"><strong>Could not load ${esc(labels[current].toLowerCase())}.</strong><p>${esc(error.message)}</p><button class="secondary-action" id="retry" type="button">Try again</button></div>`;
      content.querySelector('#retry')?.addEventListener('click', () => loadContent(renderId));
    }
  }

  function bindForms() {
    const act = async (form, operation, successText) => {
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      const oldText = submit.textContent;
      submit.textContent = 'Saving…';
      try {
        await operation();
        notice = successText;
        noticeType = 'success';
        await render();
      } catch (error) {
        notice = error.message;
        noticeType = 'error';
        await render();
      } finally {
        submit.textContent = oldText;
        submit.disabled = false;
      }
    };

    const scan = $('#scan');
    if (scan) scan.onclick = () => api('useItem', { barcode: $('#barcode').value.trim(), transactionId: crypto.randomUUID() })
      .then(() => { notice = 'Item marked used.'; noticeType = 'success'; render(); })
      .catch((error) => { notice = error.message; noticeType = 'error'; render(); });

    const newItem = $('#new-item');
    if (newItem) newItem.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(newItem);
      const [company, branch] = String(form.get('location')).split('|');
      return act(newItem, () => api('createItem', {
        item: { barcode: form.get('barcode'), productId: form.get('productId'), company, branch },
        transactionId: crypto.randomUUID(),
      }), 'Item added to branch stock.');
    };

    const adjust = $('#adjust-item');
    if (adjust) adjust.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(adjust);
      return act(adjust, () => api('adjust', {
        itemId: form.get('itemId'), newStatus: form.get('newStatus'), reason: form.get('reason'), transactionId: crypto.randomUUID(),
      }), 'Stock adjustment saved.');
    };

    const product = $('#new-product');
    if (product) product.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(product);
      return act(product, () => api('createProduct', {
        product: { name: form.get('name'), category: form.get('category'), unit: form.get('unit'), listedQuantity: form.get('listedQuantity'), description: form.get('description') },
      }), 'Product added to catalogue.');
    };

    const delivery = $('#delivery');
    if (delivery) delivery.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(delivery);
      const [toCompany, toBranch] = String(form.get('location')).split('|');
      return act(delivery, () => api('createDelivery', {
        itemIds: String(form.get('itemIds')).split(',').map((itemId) => itemId.trim()).filter(Boolean),
        toCompany, toBranch, transactionId: crypto.randomUUID(),
      }), 'Delivery sent. Stock remains in transit until the receiving branch confirms it.');
    };

    const receiveLookup = $('#receive-lookup');
    if (receiveLookup) receiveLookup.onsubmit = async (event) => {
      event.preventDefault();
      const form = new FormData(receiveLookup);
      const button = receiveLookup.querySelector('button[type="submit"]');
      const host = $('#receive-workspace');
      button.disabled = true;
      button.textContent = 'Opening…';
      try {
        const result = await api('getDeliveryForReceive', { deliveryId: form.get('deliveryId') });
        receiptState = { delivery: result.delivery, photoDataUrl: '', scanned: [], transactionId: `receive-${result.delivery.deliveryId}`, message: '', messageType: 'success' };
        updateReceiptWorkspace();
      } catch (error) {
        host.innerHTML = `<div class="notice error" role="alert">${esc(error.message)}</div>`;
      } finally {
        button.disabled = false;
        button.textContent = 'Open DO';
      }
    };
    if (receiveLookup) loadBarcodeScanner().catch(() => {});

    const newUser = $('#new-user');
    if (newUser) newUser.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(newUser);
      const [company, branch] = String(form.get('location')).split('|');
      return act(newUser, () => api('createUser', {
        user: { username: form.get('username'), displayName: form.get('displayName'), password: form.get('password'), role: form.get('role'), company, branch },
      }), 'Employee account created. Share the initial password securely.');
    };
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  render();
})();
