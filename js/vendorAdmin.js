/* =========================================================
   LINKAM VENDOR ADMIN — SUPABASE EDITION
   ========================================================= */

const supabaseClient = window.linkamSupabase;
const IMAGE_BUCKET = "product-images";

let currentUser = null;
let currentStore = null;
let products = [];
let selectedImageFile = null;
let editingImageFile = null;
//let renderCSS = null;
let editingProductId = null;
let deliveryCompanies = [];
let storeDeliveryServices = [];
let selectedDeliveryCompany = null;

const $ = (id) => document.getElementById(id);

function showToast(message) {
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2800);
}

function setAuthStatus(message) {
  const el = $("authStatus");
  if (el) el.textContent = message;
}

function formatNaira(value) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


function makeSlug(name) {
  const base = String(name || "linkam-store")
    .toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    .slice(0, 35) || "linkam-store";
  return base + "-" + Math.random().toString(36).slice(2, 7);
}

function requireClient() {
  if (supabaseClient) return true;
  setAuthStatus(window.linkamSupabaseError || "Supabase is not configured yet. Add your project credentials in js/supabaseClient.js.");
  return false;
}

async function signUp() {
  if (!requireClient()) return;
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  if (!email || password.length < 8) {
    setAuthStatus("Enter a valid email and a password with at least 8 characters.");
    return;
  }
  setAuthStatus("Creating your account...");
  const emailRedirectTo = window.location.origin + window.location.pathname;
  const { data, error } = await supabaseClient.auth.signUp({
    email,
    password,
    options: { emailRedirectTo }
  });
  if (error) return setAuthStatus(error.message);
  if (data.session) {
    await onSignedIn(data.user);
  } else {
    setAuthStatus("Account created. Check your email for the confirmation link, then return here and sign in.");
  }
}

async function resendConfirmationEmail() {
  if (!requireClient()) return;

  const email = $("authEmail").value.trim();
  if (!email) {
    setAuthStatus("Enter your email address first, then click Resend Confirmation Email.");
    $("authEmail").focus();
    return;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setAuthStatus("Please enter a valid email address.");
    $("authEmail").focus();
    return;
  }

  const button = $("resendConfirmationBtn");
  button.disabled = true;
  button.textContent = "Sending...";

  try {
    const emailRedirectTo = window.location.origin + window.location.pathname;
    const { error } = await supabaseClient.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo }
    });

    if (error) {
      const message = error.message || "Could not request another confirmation email.";
      if (/rate limit|too many requests/i.test(message)) {
        setAuthStatus("Supabase is temporarily limiting confirmation emails. Please wait before trying again; repeated requests will not bypass this limit.");
      } else {
        setAuthStatus("Could not resend confirmation email: " + message);
      }
      return;
    }

    setAuthStatus("Confirmation email requested. Check your inbox and spam folder. If the address is already confirmed, sign in instead.");
  } catch (error) {
    setAuthStatus("Could not resend confirmation email: " + (error.message || "Unknown error."));
  } finally {
    button.disabled = false;
    button.textContent = "Resend Confirmation Email";
  }
}

async function signIn() {
  if (!requireClient()) return;
  const email = $("authEmail").value.trim();
  const password = $("authPassword").value;
  if (!email || !password) return setAuthStatus("Enter your email and password.");
  setAuthStatus("Signing in...");
  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) return setAuthStatus(error.message);
  await onSignedIn(data.user);
}

async function signOut() {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.auth.signOut();
  if (error) return showToast(error.message);
  currentUser = null;
  currentStore = null;
  products = [];
  $("authForms").hidden = false;
  $("signedInPanel").hidden = true;
  setAuthStatus("You have signed out.");
  renderProducts();
  renderPreview();
  renderOrdersEmpty("Sign in to view your orders.");
}

async function onSignedIn(user) {
  currentUser = user;
  $("authForms").hidden = true;
  $("signedInPanel").hidden = false;
  $("signedInEmail").textContent = user.email || "Vendor";
  setAuthStatus("Signed in. Loading your LinkAm store...");
  await loadVendorStore();
}

async function loadVendorStore() {
  const { data: stores, error } = await supabaseClient
    .from("stores").select("*").eq("owner_id", currentUser.id).limit(1);
  if (error) {
    setAuthStatus("Could not load your store: " + error.message);
    return;
  }

  currentStore = stores && stores[0] ? stores[0] : null;
  if (currentStore) {
    $("bizName").value = currentStore.name || "";
    const { data, error: productError } = await supabaseClient
      .from("products").select("*").eq("store_id", currentStore.id).order("created_at", { ascending: true });
    if (productError) {
      setAuthStatus("Store loaded, but products could not be loaded: " + productError.message);
      return;
    }
    products = (data || []).map(p => ({
      id: p.id, name: p.name, price: Number(p.price),
      description: p.description || "", image: p.image_url || ""
    }));
    renderProducts();
    renderPreview();
    showExistingStoreLink();
    await loadOrders();
    await loadDeliveryServices();
    setAuthStatus("Your online store is connected and ready.");
  } else {
    products = [];
    renderProducts();
    renderPreview();
    renderOrdersEmpty("Create your store and share its link to start receiving orders.");
    renderDeliveryServicesEmpty("Create your store first to choose delivery providers.");
    setAuthStatus("Account ready. Add your business name, then add products.");
  }
}

async function ensureStore() {
  if (!currentUser) throw new Error("Please sign in first.");
  const name = $("bizName").value.trim();
  if (!name) throw new Error("Please enter your business name.");

  if (currentStore) {
    const { data, error } = await supabaseClient.from("stores")
      .update({ name }).eq("id", currentStore.id).select().single();
    if (error) throw error;
    currentStore = data;
    return currentStore;
  }

  const { data, error } = await supabaseClient.from("stores").insert({
    owner_id: currentUser.id,
    name,
    slug: makeSlug(name),
    is_published: true
  }).select().single();
  if (error) throw error;
  currentStore = data;
  await loadDeliveryServices();
  return currentStore;
}

async function saveBusinessData() {
  if (!currentUser || !supabaseClient) return;
  const name = $("bizName").value.trim();
  if (!name) return;
  try {
    await ensureStore();
    setAuthStatus("Business information saved online.");
  } catch (error) {
    setAuthStatus("Could not save business information: " + error.message);
  }
}

function uploadImagePreview(input, previewId, callback) {
  const file = input.files && input.files[0];
  if (!file) return callback(null);
  if (!file.type.startsWith("image/")) {
    showToast("Please select an image file.");
    input.value = "";
    return callback(null);
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast("Please choose an image smaller than 5 MB.");
    input.value = "";
    return callback(null);
  }
  callback(file);
  const reader = new FileReader();
  reader.onload = () => {
    $(previewId).innerHTML = `<img src="${reader.result}" alt="Selected product image">`;
  };
  reader.readAsDataURL(file);
}

async function uploadProductImage(file) {
  if (!file) return "";
  const store = await ensureStore();
  const extension = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${currentUser.id}/${store.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
  const { error } = await supabaseClient.storage.from(IMAGE_BUCKET).upload(path, file, {
    cacheControl: "3600", upsert: false, contentType: file.type
  });
  if (error) throw error;
  const { data } = supabaseClient.storage.from(IMAGE_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

async function addProduct() {
  if (!currentUser) return showToast("Please sign in before adding products.");
  const name = $("pName").value.trim();
  const price = $("pPrice").value.trim();
  const description = $("pDescription").value.trim();
  if (!name) return showToast("Please enter a product name.");
  if (price === "" || !Number.isFinite(Number(price)) || Number(price) < 0) return showToast("Please enter a valid price.");
  try {
    await ensureStore();
    setAuthStatus("Saving product and image online...");
    const image_url = await uploadProductImage(selectedImageFile);
    const { data, error } = await supabaseClient.from("products").insert({
      store_id: currentStore.id, name, price: Number(price), description, image_url
    }).select().single();
    if (error) throw error;
    products.push({ id: data.id, name: data.name, price: Number(data.price), description: data.description || "", image: data.image_url || "" });
    $("pName").value = ""; $("pPrice").value = ""; $("pDescription").value = ""; $("pImage").value = "";
    selectedImageFile = null;
    resetImagePreview();
    renderProducts(); renderPreview();
    setAuthStatus("Product saved to your online store.");
    showToast("Product added successfully!");
  } catch (error) {
    console.error(error);
    setAuthStatus("Could not add product: " + error.message);
    showToast("Product could not be saved.");
  }
}

function renderProducts() {
  const list = $("productList");
  if (!list) return;
  $("productCount").textContent = products.length + (products.length === 1 ? " product" : " products");
  if (!products.length) {
    list.innerHTML = `<div class="empty-products"><strong>No products yet</strong><br>Add your first product above.</div>`;
    return;
  }
  list.innerHTML = products.map((p, i) => {
    const image = p.image ? `<img src="${escapeHTML(p.image)}" alt="${escapeHTML(p.name)}">` : `<div class="product-thumb-placeholder">🛍️</div>`;
    return `<div class="product-item">
      <div class="product-thumb">${image}</div>
      <div class="product-info"><h3>${escapeHTML(p.name)}</h3>
      <div class="product-price">${formatNaira(p.price)}</div>
      <div class="product-description">${escapeHTML(p.description || "No description")}</div></div>
      <div class="product-actions">
        <button class="edit-btn" onclick="openEditModal(${i})">Edit</button>
        <button class="delete-btn" onclick="deleteProduct(${i})">Delete</button>
      </div></div>`;
  }).join("");
}

async function deleteProduct(index) {
  const product = products[index];
  if (!product || !currentUser) return;
  if (!confirm(`Delete "${product.name}"?`)) return;
  const { error } = await supabaseClient.from("products").delete().eq("id", product.id);
  if (error) return showToast("Could not delete product: " + error.message);
  products.splice(index, 1);
  renderProducts(); renderPreview();
  showToast("Product deleted.");
}

function openEditModal(index) {
  const p = products[index];
  if (!p) return;
  editingProductId = p.id;
  $("editIndex").value = index;
  $("editName").value = p.name || "";
  $("editPrice").value = p.price ?? "";
  $("editDescription").value = p.description || "";
  editingImageFile = null;
  $("editImage").value = "";
  $("editImagePreview").innerHTML = p.image ? `<img src="${escapeHTML(p.image)}" alt="Product image">` : `<div class="image-placeholder">🖼️ <span>No product image</span></div>`;
  $("editModal").classList.add("active");
}

async function saveEditedProduct() {
  const index = Number($("editIndex").value);
  const old = products[index];
  if (!old || !currentUser) return closeEditModal();
  const name = $("editName").value.trim();
  const price = $("editPrice").value.trim();
  const description = $("editDescription").value.trim();
  if (!name) return showToast("Please enter a product name.");
  if (price === "" || !Number.isFinite(Number(price)) || Number(price) < 0) return showToast("Please enter a valid price.");
  try {
    let image_url = old.image || "";
    if (editingImageFile) image_url = await uploadProductImage(editingImageFile);
    const { data, error } = await supabaseClient.from("products").update({
      name, price: Number(price), description, image_url
    }).eq("id", editingProductId).select().single();
    if (error) throw error;
    products[index] = { id: data.id, name: data.name, price: Number(data.price), description: data.description || "", image: data.image_url || "" };
    renderProducts(); renderPreview(); closeEditModal();
    showToast("Product updated successfully!");
  } catch (error) {
    showToast("Could not update product: " + error.message);
  }
}

function closeEditModal() { $("editModal").classList.remove("active"); }
function resetImagePreview() {
  $("imagePreview").innerHTML = `<div class="image-placeholder">🖼️ <span>Product image preview</span></div>`;
}
function renderPreview() {
  const preview = $("preview");
  if (!preview) return;
  const business = $("bizName").value.trim() || "Your Store";
  if (!products.length) {
    preview.innerHTML = `<div class="preview-header"><h3>${escapeHTML(business)}</h3><p>Your products will appear here.</p></div><div class="empty-products">Add products above to see your customer preview.</div>`;
    return;
  }
  preview.innerHTML = `<div class="preview-header"><h3>${escapeHTML(business)}</h3><p>Shop products and place orders directly through LinkAm.</p></div><div class="preview-products">${products.map(p => `<div class="preview-product"><div class="preview-image">${p.image ? `<img src="${escapeHTML(p.image)}" alt="${escapeHTML(p.name)}">` : "🛍️"}</div><div class="preview-product-content"><h4>${escapeHTML(p.name)}</h4><div class="price">${formatNaira(p.price)}</div></div></div>`).join("")}</div>`;
}

function showExistingStoreLink() {
  if (!currentStore) return;
  const url = new URL("store.html", window.location.href);
  url.searchParams.set("store", currentStore.slug);
  $("generatedLink").value = url.href;
  $("viewStore").href = url.href;
  $("storeLink").style.display = "block";
}

async function generateLink() {
  if (!currentUser) return showToast("Please sign in first.");
  try {
    if (!products.length) return showToast("Please add at least one product.");
    await ensureStore();
    const url = new URL("store.html", window.location.href);
    url.searchParams.set("store", currentStore.slug);
    $("generatedLink").value = url.href;
    $("viewStore").href = url.href;
    $("storeLink").style.display = "block";
    showToast("Your online store link is ready!");
  } catch (error) {
    showToast("Could not generate link: " + error.message);
  }
}

async function copyStoreLink() {
  const value = $("generatedLink").value;
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    showToast("Store link copied!");
  } catch {
    $("generatedLink").select();
    document.execCommand("copy");
    showToast("Store link copied!");
  }
}

function renderEditImage() {
  const box = $("editImagePreview");
  if (editingImageFile) return;
  const index = Number($("editIndex").value);
  const p = products[index];
  box.innerHTML = p && p.image ? `<img src="${escapeHTML(p.image)}" alt="Product image">` : `<div class="image-placeholder">🖼️ <span>No product image</span></div>`;
}

function scrollToSection(id) {
  const element = $(id);
  if (element) element.scrollIntoView({ behavior: "smooth", block: "start" });
}

const ORDER_STATUSES = ["Pending", "Confirmed", "Processing", "Shipped", "Delivered", "Cancelled"];

function renderOrdersEmpty(message) {
  const status = $("ordersStatus");
  const list = $("ordersList");
  if (status) status.textContent = message;
  if (list) list.innerHTML = "";
}

async function loadOrders() {
  if (!currentUser || !currentStore || !supabaseClient) {
    renderOrdersEmpty("Sign in and set up your store to view orders.");
    return;
  }
  const status = $("ordersStatus");
  const list = $("ordersList");
  status.textContent = "Loading your orders...";
  list.innerHTML = "";
  try {
    const { data, error } = await supabaseClient
      .from("orders")
      .select("id,order_number,customer_name,customer_phone,delivery_address,delivery_provider_name,delivery_provider_phone,subtotal,delivery_fee,total,status,created_at,order_items(id,product_name,unit_price,quantity,line_total)")
      .eq("store_id", currentStore.id)
      .order("created_at", { ascending: false });
    if (error) throw error;
    if (!data || data.length === 0) {
      status.textContent = "No orders yet. New customer orders will appear here.";
      return;
    }
    status.textContent = `${data.length} order${data.length === 1 ? "" : "s"} found.`;
    list.innerHTML = data.map(order => {
      const date = new Date(order.created_at).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
      const items = (order.order_items || []).map(item => `<div><span>${escapeHTML(item.product_name)} × ${Number(item.quantity)}</span><strong>${formatNaira(item.line_total)}</strong></div>`).join("");
      const options = ORDER_STATUSES.map(value => `<option value="${value}" ${order.status === value ? "selected" : ""}>${value}</option>`).join("");
      return `<article class="linkam-order">
        <div class="linkam-order-head"><div><h3>${escapeHTML(order.order_number || "Order")}</h3><div class="linkam-order-meta">${escapeHTML(date)}</div></div><strong>${escapeHTML(order.status)}</strong></div>
        <div class="linkam-order-grid">
          <div class="linkam-order-detail"><strong>Customer</strong>${escapeHTML(order.customer_name)}<br>${escapeHTML(order.customer_phone)}</div>
          <div class="linkam-order-detail"><strong>Delivery address</strong>${escapeHTML(order.delivery_address)}</div>
        </div>
        <div class="linkam-order-detail"><strong>Delivery provider</strong>${escapeHTML(order.delivery_provider_name || "Not specified")}${order.delivery_provider_phone ? `<br>${escapeHTML(order.delivery_provider_phone)}` : ""}</div>
        <div class="linkam-order-items"><strong>Items</strong>${items || "<div>No item details found.</div>"}</div>
        <div class="linkam-order-bottom"><span class="linkam-order-total">Total: ${formatNaira(order.total)}</span><label>Update status <select aria-label="Update order status" onchange="updateOrderStatus('${order.id}', this.value)">${options}</select></label></div>
      </article>`;
    }).join("");
  } catch (error) {
    console.error("Could not load orders:", error);
    status.textContent = "Could not load orders: " + (error.message || "Unknown error");
  }
}

async function updateOrderStatus(orderId, nextStatus) {
  if (!currentStore || !ORDER_STATUSES.includes(nextStatus)) return;
  try {
    const { error } = await supabaseClient.from("orders")
      .update({ status: nextStatus })
      .eq("id", orderId)
      .eq("store_id", currentStore.id);
    if (error) throw error;
    showToast("Order status updated.");
    await loadOrders();
  } catch (error) {
    showToast("Could not update order: " + (error.message || "Unknown error"));
    await loadOrders();
  }
}


function renderDeliveryServicesEmpty(message) {
  const status = $("deliveryServicesStatus");
  const list = $("deliveryCompaniesList");
  if (status) status.textContent = message;
  if (list) list.innerHTML = "";
  if ($("deliveryConfigPanel")) $("deliveryConfigPanel").hidden = true;
}

async function loadDeliveryServices() {
  if (!currentUser || !currentStore || !supabaseClient) {
    renderDeliveryServicesEmpty("Sign in and set up your store to manage delivery services.");
    return;
  }
  const status = $("deliveryServicesStatus");
  const list = $("deliveryCompaniesList");
  status.textContent = "Loading approved delivery providers...";
  list.innerHTML = "";
  try {
    const [{ data: companies, error: companyError }, { data: configured, error: configuredError }] = await Promise.all([
      supabaseClient.from("delivery_companies").select("id,name,source_type,website,description,logo_url,phone,is_active").eq("is_active", true).order("name"),
      supabaseClient.from("store_delivery_services").select("id,delivery_company_id,delivery_fee,delivery_contact_phone,delivery_description,coverage_areas,estimated_delivery,tracking_url,instructions,is_active").eq("store_id", currentStore.id)
    ]);
    if (companyError) throw companyError;
    if (configuredError) throw configuredError;
    deliveryCompanies = companies || [];
    storeDeliveryServices = configured || [];
    if (!deliveryCompanies.length) {
      status.textContent = "No approved delivery providers are currently available. Please check again later.";
      return;
    }
    const configuredByCompany = new Map();
    storeDeliveryServices.forEach(service => {
      if (!service.delivery_company_id) return;
      const existing = configuredByCompany.get(service.delivery_company_id);
      if (!existing || (!existing.is_active && service.is_active)) {
        configuredByCompany.set(service.delivery_company_id, service);
      }
    });
    status.textContent = `${deliveryCompanies.length} approved provider${deliveryCompanies.length === 1 ? "" : "s"} available. Select a provider to view its details and configure it for your store.`;
    list.innerHTML = deliveryCompanies.map(company => {
      const service = configuredByCompany.get(company.id);
      const logo = company.logo_url
        ? `<img class="delivery-company-logo" src="${escapeHTML(company.logo_url)}" alt="${escapeHTML(company.name)} logo">`
        : `<div class="delivery-company-logo delivery-company-placeholder" aria-hidden="true">↗</div>`;
      return `<article class="delivery-company-card">
        <div class="delivery-company-head">${logo}<div><h3>${escapeHTML(company.name)}</h3><small>${escapeHTML(String(company.source_type || "delivery provider").replaceAll("_", " "))}</small></div>${service?.is_active ? `<span class="delivery-selected-badge">In your store</span>` : ""}</div>
        <p>${escapeHTML(company.description || "Approved LinkAm delivery provider.")}</p>
        <div class="delivery-company-meta">${company.phone ? `<span>Phone: ${escapeHTML(company.phone)}</span>` : ""}${company.website ? `<span>Website: ${escapeHTML(company.website)}</span>` : ""}</div>
        <div class="delivery-company-actions"><button type="button" class="secondary-btn" data-configure-delivery="${escapeHTML(company.id)}">${service ? "View / manage" : "Use this provider"}</button></div>
      </article>`;
    }).join("");
  } catch (error) {
    console.error("Could not load delivery services:", error);
    status.textContent = "Could not load delivery providers: " + (error.message || "Unknown error");
  }
}

function configureDeliveryCompany(companyId) {
  const company = deliveryCompanies.find(item => item.id === companyId);
  if (!company) return;
  selectedDeliveryCompany = company;
  const service = storeDeliveryServices.find(item => item.delivery_company_id === companyId);
  $("deliveryConfigTitle").textContent = company.name;
  $("deliveryConfigDescription").textContent = company.description || "Approved LinkAm delivery provider.";
  $("deliveryConfigContact").textContent = [company.phone ? "Provider phone: " + company.phone : "", company.website ? "Website: " + company.website : ""].filter(Boolean).join(" · ");
  $("deliveryFee").value = service?.delivery_fee ?? 0;
  $("deliveryContactPhone").value = service?.delivery_contact_phone || company.phone || "";
  $("deliveryEstimate").value = service?.estimated_delivery || "";
  $("deliveryCoverage").value = (service?.coverage_areas || []).join(", ");
  $("deliveryInstructions").value = service?.instructions || "";
  $("deliveryTrackingUrl").value = service?.tracking_url || "";
  $("deliveryVendorDescription").value = service?.delivery_description || "";
  $("removeDeliveryServiceBtn").hidden = !service?.is_active;
  $("deliveryConfigPanel").hidden = false;
  $("deliveryConfigPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveDeliveryService(event) {
  event.preventDefault();
  if (!currentStore || !selectedDeliveryCompany) return showToast("Choose a delivery provider first.");
  const fee = Number($("deliveryFee").value);
  if (!Number.isFinite(fee) || fee < 0) return showToast("Enter a valid delivery fee.");
  const existing = storeDeliveryServices.find(item => item.delivery_company_id === selectedDeliveryCompany.id && item.is_active)
    || storeDeliveryServices.find(item => item.delivery_company_id === selectedDeliveryCompany.id);
  const payload = {
    store_id: currentStore.id,
    delivery_company_id: selectedDeliveryCompany.id,
    custom_company_name: null,
    delivery_fee: fee,
    delivery_contact_phone: $("deliveryContactPhone").value.trim() || null,
    delivery_description: $("deliveryVendorDescription").value.trim() || null,
    coverage_areas: $("deliveryCoverage").value.split(/[\n,;]/).map(value => value.trim()).filter(Boolean),
    estimated_delivery: $("deliveryEstimate").value.trim() || null,
    tracking_url: $("deliveryTrackingUrl").value.trim() || null,
    instructions: $("deliveryInstructions").value.trim() || null,
    is_active: true
  };
  const button = $("saveDeliveryServiceBtn");
  button.disabled = true;
  try {
    const query = existing
      ? supabaseClient.from("store_delivery_services").update(payload).eq("id", existing.id)
      : supabaseClient.from("store_delivery_services").insert(payload);
    const { error } = await query;
    if (error) throw error;
    showToast(selectedDeliveryCompany.name + " is now available in your store.");
    await loadDeliveryServices();
    $("deliveryConfigPanel").hidden = true;
  } catch (error) {
    showToast("Could not save delivery service: " + (error.message || "Unknown error"));
  } finally {
    button.disabled = false;
  }
}

async function removeDeliveryService() {
  if (!selectedDeliveryCompany || !currentStore) return;
  const existing = storeDeliveryServices.find(item => item.delivery_company_id === selectedDeliveryCompany.id && item.is_active);
  if (!existing) return;
  const button = $("removeDeliveryServiceBtn");
  button.disabled = true;
  try {
    const { error } = await supabaseClient.from("store_delivery_services").update({ is_active: false }).eq("id", existing.id).eq("store_id", currentStore.id);
    if (error) throw error;
    showToast("Delivery provider removed from your store.");
    await loadDeliveryServices();
    $("deliveryConfigPanel").hidden = true;
  } catch (error) {
    showToast("Could not remove provider: " + (error.message || "Unknown error"));
  } finally {
    button.disabled = false;
  }
}

function initializeVendorAdmin() {
  $("signInBtn").addEventListener("click", signIn);
  $("signUpBtn").addEventListener("click", signUp);
  $("resendConfirmationBtn").addEventListener("click", resendConfirmationEmail);
  $("signOutBtn").addEventListener("click", signOut);
  $("refreshOrdersBtn").addEventListener("click", loadOrders);
  $("refreshDeliveryServicesBtn").addEventListener("click", loadDeliveryServices);
  $("deliveryCompaniesList").addEventListener("click", event => {
    const button = event.target.closest("[data-configure-delivery]");
    if (button) configureDeliveryCompany(button.dataset.configureDelivery);
  });
  $("deliveryConfigForm").addEventListener("submit", saveDeliveryService);
  $("removeDeliveryServiceBtn").addEventListener("click", removeDeliveryService);
  $("closeDeliveryConfigBtn").addEventListener("click", () => { $("deliveryConfigPanel").hidden = true; });
  $("bizName").addEventListener("input", renderPreview);
  $("bizName").addEventListener("change", saveBusinessData);
  $("pImage").addEventListener("change", function () {
    uploadImagePreview(this, "imagePreview", file => selectedImageFile = file);
  });
  $("editImage").addEventListener("change", function () {
    uploadImagePreview(this, "editImagePreview", file => editingImageFile = file);
  });
  $("editModal").addEventListener("click", e => { if (e.target === $("editModal")) closeEditModal(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeEditModal(); });

  renderProducts();
  renderPreview();

  if (!requireClient()) {
    $("authForms").hidden = true;
    return;
  }
  supabaseClient.auth.getSession().then(({ data, error }) => {
    if (error) setAuthStatus(error.message);
    else if (data.session) onSignedIn(data.session.user);
    else setAuthStatus("Sign in or create a vendor account to continue.");
  });
  supabaseClient.auth.onAuthStateChange((_event, session) => {
    if (session && session.user && (!currentUser || currentUser.id !== session.user.id)) {
      onSignedIn(session.user);
    }
  });
}

document.addEventListener("DOMContentLoaded", initializeVendorAdmin);
