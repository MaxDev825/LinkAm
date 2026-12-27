(() => {
  "use strict";

  const client = window.linkamSupabase;
  const STORE_URL = "store.html?store=";
  const $ = (id) => document.getElementById(id);

  const state = { stores: [], products: [], search: "" };

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function money(value) {
    return new Intl.NumberFormat("en-NG", {
      style: "currency", currency: "NGN", maximumFractionDigits: 0
    }).format(Number(value) || 0);
  }

  function showToast(message) {
    const toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    window.setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function storeHref(slug) {
    return STORE_URL + encodeURIComponent(slug);
  }

  function renderStores() {
    const grid = $("storeGrid");
    const note = $("storeNote");
    if (!grid) return;

    if (!state.stores.length) {
      grid.innerHTML = `<div class="empty-card">No published stores are available yet. Be one of the first businesses to <a href="vendorAdmin.html">create a store</a> on LinkAm.</div>`;
      if (note) note.textContent = "New stores will appear here after they are published.";
      return;
    }

    grid.innerHTML = state.stores.map((store) => {
      const name = escapeHTML(store.name || "LinkAm Store");
      const initial = escapeHTML((store.name || "L").trim().charAt(0).toUpperCase());
      return `
        <a class="store-card" href="${storeHref(store.slug || "")}" aria-label="Visit ${name}">
          <span class="store-avatar" aria-hidden="true">${initial}</span>
          <span class="store-card-copy">
            <h3>${name}</h3>
            <p>Discover this LinkAm store</p>
            <span class="store-visit">Visit store →</span>
          </span>
        </a>`;
    }).join("");

    if (note) note.textContent = `${state.stores.length} published ${state.stores.length === 1 ? "store" : "stores"} shown. Select a card to visit its storefront.`;
  }

  function renderProducts() {
    const grid = $("productGrid");
    const note = $("productNote");
    if (!grid) return;

    const query = state.search.trim().toLowerCase();
    const filtered = state.products.filter((product) => {
      const haystack = `${product.name || ""} ${product.description || ""} ${product.storeName || ""}`.toLowerCase();
      return haystack.includes(query);
    });

    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-card">${query ? "No matching products found. Try a different search." : "No products are available yet. Check back soon as LinkAm stores add their products."}</div>`;
      if (note) note.textContent = query ? "Search results update as you type." : "Products from published stores will appear here automatically.";
      return;
    }

    grid.innerHTML = filtered.map((product) => {
      const name = escapeHTML(product.name || "Product");
      const storeName = escapeHTML(product.storeName || "LinkAm Store");
      const image = product.image_url ? `<img src="${escapeHTML(product.image_url)}" alt="${name}" loading="lazy" onerror="this.remove();">` : `<span class="product-placeholder" aria-hidden="true">✳</span>`;
      return `
        <article class="product-card">
          <a class="product-link" href="${storeHref(product.storeSlug || "")}" aria-label="View ${name} at ${storeName}">
            <div class="product-image">${image}</div>
            <div class="product-info">
              <h3>${name}</h3>
              <p>Sold by ${storeName}</p>
              <div class="product-bottom">
                <strong class="product-price">${money(product.price)}</strong>
                <span class="product-store">Visit store →</span>
              </div>
            </div>
          </a>
        </article>`;
    }).join("");

    if (note) note.textContent = "Select any product card to visit the store selling it.";
  }

  async function loadMarketplace() {
    if (!client) {
      $("storeGrid").innerHTML = `<div class="empty-card">The LinkAm database connection could not be started. Please check that the Supabase client script is loading correctly.</div>`;
      $("productGrid").innerHTML = `<div class="empty-card">Products are temporarily unavailable.</div>`;
      console.error(window.linkamSupabaseError || "window.linkamSupabase is not available.");
      return;
    }

    try {
      const { data: stores, error: storeError } = await client
        .from("stores")
        .select("id,name,slug")
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .limit(8);

      if (storeError) throw storeError;
      state.stores = stores || [];
      renderStores();

      if (!state.stores.length) {
        state.products = [];
        renderProducts();
        return;
      }

      const storeIds = state.stores.map((store) => store.id);
      const storeById = new Map(state.stores.map((store) => [store.id, store]));

      const { data: products, error: productError } = await client
        .from("products")
        .select("id,name,price,description,image_url,store_id,created_at")
        .in("store_id", storeIds)
        .order("created_at", { ascending: false })
        .limit(12);

      if (productError) throw productError;

      state.products = (products || []).map((product) => {
        const store = storeById.get(product.store_id);
        return {
          ...product,
          storeName: store ? store.name : "LinkAm Store",
          storeSlug: store ? store.slug : ""
        };
      }).filter((product) => product.storeSlug);

      renderProducts();
    } catch (error) {
      console.error("Could not load LinkAm marketplace:", error);
      $("storeGrid").innerHTML = `<div class="empty-card">We couldn't load stores right now. Please refresh the page in a moment.</div>`;
      $("productGrid").innerHTML = `<div class="empty-card">We couldn't load products right now. Please try again shortly.</div>`;
      showToast("Marketplace data could not be loaded.");
    }
  }

  function setupNavigation() {
    const toggle = $("menuToggle");
    const nav = $("mainNav");
    if (toggle && nav) {
      toggle.addEventListener("click", () => {
        const isOpen = nav.classList.toggle("open");
        toggle.setAttribute("aria-expanded", String(isOpen));
        toggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
      });
      nav.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
        nav.classList.remove("open");
        toggle.setAttribute("aria-expanded", "false");
      }));
    }

    const search = $("productSearch");
    if (search) {
      search.addEventListener("input", () => {
        state.search = search.value;
        renderProducts();
      });
    }

    $("year").textContent = new Date().getFullYear();
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupNavigation();
    loadMarketplace();
  });
})();

function showMethods(){
  const el = document.getElementById('signInMethods');
  if(el) el.style.display = el.style.display === 'block' ? 'none' : 'block';
}
