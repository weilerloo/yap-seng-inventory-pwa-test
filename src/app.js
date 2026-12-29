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
    const timeout = setTimeout(() => controller.abort(), 30000);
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
    if (!token) return showLogin();
    try {
      if (!user) user = (await api('me')).user;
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

      $('#logout').onclick = async () => {
        try { await api('logout'); } catch { /* The local session still needs to be cleared. */ }
        token = '';
        user = null;
        sessionStorage.removeItem('ysg-token');
        notice = '';
        showLogin();
      };
      document.querySelectorAll('[data-tab]').forEach((button) => {
        button.onclick = () => {
          current = button.dataset.tab;
          notice = '';
          render();
        };
      });
      await loadContent();
    } catch (error) {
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
      columns: ['Delivery ID', 'Status', 'From', 'To', 'Created'],
      rows: items.map((item) => [
        value(item, 'deliveryId', 'DO_ID'),
        value(item, 'status', 'Status'),
        locationText(value(item, 'fromCompany'), value(item, 'fromBranch')) || value(item, 'From_Location'),
        locationText(value(item, 'toCompany'), value(item, 'toBranch')) || value(item, 'To_Location'),
        value(item, 'createdAt', 'Created_At'),
      ]),
    };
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

  async function loadContent() {
    const content = $('#content');
    content.innerHTML = `<div class="loading-state"><span class="loading-dot"></span>Loading ${esc(labels[current].toLowerCase())}…</div>`;
    try {
      const result = await api('list', { entity: current });
      const items = result.items || [];
      const productsResult = ['Individual_Items', 'Inventory_Summary', 'Stock_Movements'].includes(current)
        ? await api('list', { entity: 'Products' }) : { items: [] };
      const products = productsResult.items || [];
      const inventoryResult = current === 'Stock_Movements'
        ? await api('list', { entity: 'Individual_Items' }) : { items: [] };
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
              <form class="form-card form-stack" id="receive">
                <h3>Confirm receiving</h3>
                ${formField('Delivery ID', 'deliveryId', { required: true })}
                <button class="secondary-action" type="submit">Confirm delivery</button>
              </form>
            </div>`;
        } else {
          tools = `<div class="section-heading"><h3>Confirm receiving</h3><p>Confirm only deliveries addressed to your assigned branch.</p></div><form class="form-card form-stack compact-form" id="receive">${formField('Delivery ID', 'deliveryId', { required: true })}<button class="primary-action" type="submit">Confirm delivery</button></form>`;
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
      $('#refresh').onclick = loadContent;
      bindForms();
    } catch (error) {
      content.innerHTML = `<div class="notice error" role="alert"><strong>Could not load ${esc(labels[current].toLowerCase())}.</strong><p>${esc(error.message)}</p><button class="secondary-action" id="retry" type="button">Try again</button></div>`;
      $('#retry').onclick = loadContent;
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

    const receive = $('#receive');
    if (receive) receive.onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(receive);
      return act(receive, () => api('receiveDelivery', { deliveryId: form.get('deliveryId'), transactionId: crypto.randomUUID() }), 'Delivery received into this branch.');
    };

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
