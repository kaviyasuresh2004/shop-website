(() => {
  const byId = id => document.getElementById(id);
  const panels = selector => document.querySelector(selector)?.closest('section');
  const workspace = byId('workspace');
  const nav = byId('staffNavigation');
  const overview = byId('staffOverview');
  const invoices = byId('posInvoices');
  const archivePanel = byId('archivedProducts');
  const archiveForm = byId('delete_product');
  const accounts = panels('#workerAccounts');
  const permissionForm = byId('workerPermissions');
  const viewGroups = [
    ['overview', 'Overview', 'Ringkasan', [overview]],
    ['images', 'Product images', 'Gambar produk', [panels('#productPhotoForm')]],
    ['products', 'Products & prices', 'Produk & harga', [panels('#product'), panels('#sellingPriceForm'), panels('#productDetailsForm'), panels('#categoryForm'), archivePanel]],
    ['stock', 'Stock', 'Stok', [panels('#adjust')]],
    ['invoices', 'Tally invoices', 'Invois Tally', [invoices]],
    ['orders', 'Customer orders', 'Pesanan pelanggan', [panels('#orders'), panels('#bulkRequests')]],
    ['sales', 'Sales', 'Jualan', [panels('#sale'), panels('#sales'), panels('#promotion')]],
    ['employees', 'Employees', 'Pekerja', [accounts, panels('#user')], true],
    ['settings', 'Settings & backups', 'Tetapan & sandaran', [byId('shopSettingsPanel'), panels('#catalogueImportForm'), panels('#import')], true],
    ['audit', 'Audit history', 'Sejarah audit', [panels('#audit')], true],
  ];
  const stockList = byId('staffStockList');
  viewGroups.find(([key]) => key === 'stock')[3].unshift(stockList);
  const productForm = byId('product');
  while (productForm.nextElementSibling) stockList.append(productForm.nextElementSibling);
  archivePanel.prepend(archiveForm);
  accounts.append(permissionForm);
  const receipt = byId('posReceipt');
  const receiptResult = byId('posResult');
  const apply = byId('posApply');
  let reviewed = null;
  let selectedEmployee = null;

  function navigate(view) {
    const url = new URL(location.href);
    url.pathname = view === 'orders' ? '/staff/orders' : '/staff';
    if (view === 'orders') url.searchParams.delete('view');
    else url.searchParams.set('view',view);
    url.hash = '';
    history.pushState(null,'',url);
    update();
    window.scrollTo(0,0);
  }

  function renderPermissions() {
    const workers = staff.worker_permissions || {};
    const select = permissionForm.elements.worker;
    select.replaceChildren(...Object.keys(workers).map(name => new Option(name,name)));
    if (selectedEmployee && workers[selectedEmployee]) select.value = selectedEmployee;
    permissionForm.hidden = !select.value;
    if (select.value) {
      for (const [key,value] of Object.entries(workers[select.value])) permissionForm.elements[key].checked = value;
    }
  }

  function update() {
    if (!staff) return;
    const owner = staff.user.role === 'admin';
    const wanted = location.pathname === '/staff/orders' ? 'orders' : new URL(location.href).searchParams.get('view') || 'overview';
    const available = viewGroups.filter(([key,,,,ownerOnly]) => !ownerOnly || owner);
    const view = available.some(([key]) => key === wanted) ? wanted : 'overview';
    nav.replaceChildren(...available.map(([key,en,ms]) => {
      const a = document.createElement('a');
      a.href = key === 'orders' ? '/staff/orders' : '/staff?view='+key;
      a.textContent = I18n.language === 'ms' ? ms : en;
      if (key === view) a.setAttribute('aria-current','page');
      a.onclick = event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(key);
      };
      return a;
    }));
    for (const [key,,,sections] of viewGroups) {
      for (const section of sections) if (section) section.hidden = key !== view;
    }
    const rights = staff.permissions;
    receipt.elements.mode.options[1].disabled = !rights.stock;
    if (!rights.stock && receipt.elements.mode.value === "purchase") {
      receipt.elements.mode.value = "sale";
      invoiceModeChanged();
    }
    byId("purchaseHelp").hidden = receipt.elements.mode.value !== "purchase" || !rights.create;
    byId('product').hidden = !rights.create;
    byId('product').elements.id.closest('label').hidden = !owner;
    if (!owner && !rights.price) byId('product').elements.price.value = '0';
    byId('product').elements.price.readOnly = !rights.price;
    panels('#sellingPriceForm').hidden ||= !rights.price;
    panels('#adjust').hidden ||= !rights.stock;
    panels('#sale').hidden ||= !rights.stock;
    archivePanel.hidden ||= !owner && !rights.archive;
    archiveForm.hidden = !rights.archive;
    byId('staffRoleHeading').textContent = owner ? 'Owner dashboard' : 'Employee dashboard';
    const withPhotos = data.products.filter(product => product.photo_urls?.length).length;
    byId('staffPhotoSummary').textContent = withPhotos.toLocaleString()+' of '+data.products.length.toLocaleString()+' active products have uploaded photos.';
    const restoreForm = byId('restoreProduct');
    const archived = staff.archived || [];
    restoreForm.hidden = !owner || !archived.length;
    restoreForm.elements.product.replaceChildren(...archived.map(p => new Option(p.name+' · '+p.sku,p.id)));
    byId('staffPhotoActivity').replaceChildren(...(staff.photo_activity || []).map(row => {
      const item = document.createElement('li');
      item.textContent = row.actor+' · '+row.uploads;
      return item;
    }));
    byId('posHistory').replaceChildren(...(staff.pos_history || []).map(row => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '/api/pos-attachment?reference='+encodeURIComponent(row.reference);
      link.textContent = row.filename;
      item.append(row.reference+' · '+row.invoice_date+' · ',link,' · '+row.actor);
      return item;
    }));
    if (owner && view === 'employees') renderPermissions();
  }

  function invoiceModeChanged() {
    const purchase = receipt.elements.mode.value === "purchase";
    byId("purchaseSupplier").hidden = !purchase;
    receipt.elements.supplier.required = purchase;
    byId("purchaseHelp").hidden = !purchase || !staff?.permissions.create;
    receipt.elements.lines.value = "";
    byId("posExtracted").replaceChildren();
    clearReview();
  }
  receipt.elements.mode.onchange = invoiceModeChanged;

  function clearReview() {
    reviewed = null;
    apply.disabled = true;
    byId('posReview').replaceChildren();
  }

  function readFile(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => resolve(String(reader.result).split(',',2)[1]);
      reader.readAsDataURL(file);
    });
  }

  function renderInvoiceRows(rows) {
    const target = byId('posExtracted');
    const list = document.createElement('ol');
    const reviewedRows = rows.map(row => {
      const item = document.createElement('li');
      const heading = document.createElement('p');
      heading.textContent = row.description+' · '+row.quantity+' '+row.unit;
      const productLabel = document.createElement('label');
      productLabel.append('Catalogue SKU ');
      const sku = document.createElement('input');
      sku.required = true;
      sku.placeholder = 'Select a suggestion or enter an SKU';
      productLabel.append(sku);
      const suggestions = document.createElement('select');
      suggestions.setAttribute('aria-label','Catalogue suggestions for '+row.description);
      suggestions.append(new Option('Choose a catalogue suggestion',''));
      for (const p of row.candidates) {
        const unit = p.unit && p.unit !== '0' ? ' · stock unit '+p.unit : ' · verify stock unit';
        suggestions.add(new Option(p.name+' · '+p.sku+unit,p.sku));
      }
      suggestions.onchange = () => {if (suggestions.value) sku.value = suggestions.value;};
      const quantityLabel = document.createElement('label');
      quantityLabel.append(' Stock units ');
      const quantity = document.createElement('input');
      quantity.type = 'number';
      quantity.min = 1;
      quantity.max = 1000000;
      quantity.step = 1;
      quantity.value = row.quantity;
      quantity.required = true;
      quantityLabel.append(quantity);
      const newName = document.createElement("input");
      newName.maxLength = 200;
      item.append(heading,suggestions,productLabel,quantityLabel);
      if (receipt.elements.mode.value === "purchase" && staff.permissions.create) {
        const label = document.createElement("label");
        label.append("New item name (only for a new SKU) ",newName);
        item.append(label);
      }
      list.append(item);
      for (const input of [sku,suggestions,quantity]) input.addEventListener('input',()=>{
        receipt.elements.lines.value = '';
        clearReview();
      });
      return {sku,quantity,newName};
    });
    const help = document.createElement('p');
    help.textContent = rows.length+' items read. Compare against the full invoice and confirm each SKU and stock unit.';
    const confirmLines = document.createElement('button');
    confirmLines.type = 'button';
    confirmLines.className = 'button navy';
    confirmLines.textContent = 'Use reviewed lines';
    confirmLines.onclick = () => {
      if (reviewedRows.some(({sku,quantity}) => !sku.value.trim() || !quantity.checkValidity())) {
        receiptResult.textContent = 'Choose a valid SKU and whole stock quantity for every line.';
        return;
      }
      receipt.elements.lines.value = reviewedRows.map(({sku,quantity,newName})=>[sku.value.trim(),quantity.value,newName.value.trim()].filter(Boolean).join(",")).join('\n');
      clearReview();
      target.replaceChildren();
      receiptResult.textContent = 'Review the SKU list, then select Preview stock changes.';
    };
    target.replaceChildren(help,list,confirmLines);
  }

  byId('posRead').onclick = async () => {
    clearReview();
    const file = receipt.elements.file.files[0];
    const button = byId('posRead');
    const preview = byId('posPreview');
    byId('posExtracted').replaceChildren();
    if (!file || file.size > 5_000_000) {
      receiptResult.textContent = 'Choose a PDF or image of 5 MB or less.';
      return;
    }
    button.disabled = true;
    preview.disabled = true;
    receipt.elements.lines.value = '';
    receiptResult.textContent = 'Reading invoice…';
    try {
      const mode = receipt.elements.mode.value;
      const attachment = await readFile(file);
      const response = await api('pos-read',{filename:file.name,attachment});
      if (receipt.elements.file.files[0] !== file || receipt.elements.mode.value !== mode) return;
      renderInvoiceRows(response.rows);
      receiptResult.textContent = '';
    } catch (error) {
      receiptResult.textContent = error.message || 'Could not read the selected file.';
    } finally {
      button.disabled = false;
      preview.disabled = false;
    }
  };

  receipt.addEventListener('input',clearReview);
  receipt.elements.file.addEventListener('change',()=>{
    byId('posExtracted').replaceChildren();
    receipt.elements.lines.value = '';
  });
  receipt.onsubmit = async event => {
    event.preventDefault();
    clearReview();
    receiptResult.textContent = '';
    const button = byId('posPreview');
    button.disabled = true;
    try {
      const file = receipt.elements.file.files[0];
      if (!file || file.size > 5_000_000) throw Error('Choose an invoice of 5 MB or less.');
      const payload = {
        reference:receipt.elements.reference.value, invoice_date:receipt.elements.invoice_date.value,
        filename:file.name, attachment:await readFile(file),
        mode:receipt.elements.mode.value, supplier:receipt.elements.supplier.value,
      };
      const lines = receipt.elements.lines.value.trim();
      if (lines) payload.lines = lines.split(/\r?\n/).map(line => {
        const [sku,quantity,...name] = line.split(',');
        if (!sku?.trim() || !quantity?.trim()) throw Error('Enter each review line as SKU,Quantity or SKU,Quantity,New item name.');
        return {sku:sku.trim(),quantity:quantity.trim(),new_name:name.join(',').trim()};
      });
      const response = await api('pos-preview',payload);
      reviewed = {...payload,reviewed:response.lines};
      byId('posReview').replaceChildren(...response.lines.map(row => {
        const item = document.createElement('li');
        item.textContent = row.name+' ('+row.sku+') · '+row.before+(row.id === null ? ' (new item)' : '')+(payload.mode === 'purchase' ? ' + ' : ' − ')+row.quantity+' = '+row.after;
        return item;
      }));
      receiptResult.textContent = 'Check the products and quantities against the invoice before applying.';
      apply.disabled = false;
    } catch (error) { receiptResult.textContent = error.message || 'Could not read the selected file.'; }
    finally { button.disabled = false; }
  };
  apply.onclick = async () => {
    if (!reviewed || !confirm('Apply these reviewed stock changes once for this invoice?')) return;
    const payload = reviewed;
    clearReview();
    try {
      await api('pos-apply',payload);
      receipt.reset();
      invoiceModeChanged();
      await load();
      receiptResult.textContent = 'Applied invoice '+payload.reference+'.';
    } catch (error) { receiptResult.textContent = error.message; }
  };
  permissionForm.elements.worker.onchange = () => {
    selectedEmployee = permissionForm.elements.worker.value;
    renderPermissions();
  };
  permissionForm.onsubmit = async event => {
    event.preventDefault();
    try {
      const rights = Object.fromEntries(['create','archive','price','stock'].map(key => [key,permissionForm.elements[key].checked]));
      await api('worker-permissions',{name:permissionForm.elements.worker.value,rights});
      await load();
      show('Employee permissions saved.');
    } catch (error) { show(error.message); }
  };
  byId('restoreProduct').onsubmit = async event => {
    event.preventDefault();
    try {
      await api('restore_product',{product:event.currentTarget.elements.product.value});
      await load();
      show('Product restored.');
    } catch (error) { show(error.message); }
  };
  archiveForm.querySelector('button').dataset.t = 'archiveStaffProduct';
  workspace.addEventListener('click', event => {
    const link = event.target.closest('#shopSettingsJump, #workerManagementLink');
    if (!link) return;
    event.preventDefault();
    navigate(link.id === 'shopSettingsJump' ? 'settings' : 'employees');
  });
  window.addEventListener('popstate',update);
  window.addEventListener('staff-workspace-rendered',update);
})();
