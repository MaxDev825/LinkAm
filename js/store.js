/* =========================================================
   LINKAM STORE Functionality
   ========================================================= */


/* ---------------------------------------------------------
   STORE DATA
   --------------------------------------------------------- */

let store = {
  biz: "LinkAm Store",
  products: []
};


/* ---------------------------------------------------------
   CART
   --------------------------------------------------------- */

let cart = [];


/* ---------------------------------------------------------
   LOAD STORE DATA FROM URL
   --------------------------------------------------------- */

async function loadStoreData() {
  const params = new URLSearchParams(window.location.search);
  const slug = params.get("store");

  if (!slug) {
    showEmptyStore();
    return;
  }
  if (!window.linkamSupabase) {
    showEmptyStore();
    console.error(window.linkamSupabaseError || "Supabase is not configured.");
    return;
  }

  try {
    const client = window.linkamSupabase;
    const { data: storeRow, error: storeError } = await client
      .from("stores").select("id,name,slug")
      .eq("slug", slug).eq("is_published", true).maybeSingle();

    if (storeError) throw storeError;
    if (!storeRow) {
      showEmptyStore();
      return;
    }

    const { data: productRows, error: productError } = await client
      .from("products").select("id,name,price,description,image_url")
      .eq("store_id", storeRow.id).order("created_at", { ascending: true });

    if (productError) throw productError;

    store = {
      biz: storeRow.name || "LinkAm Store",
      products: (productRows || []).map(p => ({
        id: p.id,
        name: p.name,
        price: Number(p.price),
        description: p.description || "",
        image: p.image_url || ""
      }))
    };

    document.title = store.biz + " | LinkAm";
    document.getElementById("headerStoreName").textContent = store.biz;
    document.getElementById("heroStoreName").textContent = store.biz;
    renderProducts();
    updateCart();
  } catch (error) {
    console.error("Could not load online store:", error);
    showEmptyStore();
    showToast("Could not load this store. Please try again.");
  }
}

/* ---------------------------------------------------------
   BASE64 DECODER
   --------------------------------------------------------- */

function decodeBase64(value) {

  /*
    The Vendor Admin uses UTF-8-safe Base64.
  */

  const binary = atob(value);

  const bytes = Uint8Array.from(
    binary,
    char => char.charCodeAt(0)
  );

  return new TextDecoder("utf-8")
    .decode(bytes);

}


/* ---------------------------------------------------------
   FORMAT NAIRA
   --------------------------------------------------------- */

function money(value) {

  const amount = Number(value) || 0;

  return new Intl.NumberFormat(
    "en-NG",
    {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0
    }
  ).format(amount);

}


/* ---------------------------------------------------------
   ESCAPE HTML
   --------------------------------------------------------- */

function escapeHTML(value) {

  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

}


/* ---------------------------------------------------------
   RENDER PRODUCTS
   --------------------------------------------------------- */

function renderProducts() {

  const container =
    document.getElementById("products");

  const search =
    document.getElementById("searchInput")
      .value
      .trim()
      .toLowerCase();


  const products =
    store.products.filter(product => {

      const name =
        String(product.name || "")
          .toLowerCase();

      const description =
        String(product.description || "")
          .toLowerCase();

      return (
        name.includes(search) ||
        description.includes(search)
      );

    });


  document.getElementById("productCount")
    .textContent =
      products.length +
      (products.length === 1
        ? " product"
        : " products");


  if (products.length === 0) {

    container.innerHTML = `
      <div class="empty" style="grid-column:1/-1;">
        <h3>No products found</h3>
        <p>Try another search.</p>
      </div>
    `;

    return;

  }


  container.innerHTML = products
    .map((product) => {

      const originalIndex =
        store.products.indexOf(product);


      const name =
        escapeHTML(
          product.name || "Unnamed Product"
        );


      const description =
        escapeHTML(
          product.description ||
          "No description available."
        );


      const price =
        money(product.price);


      const image =
        product.image ||
        product.imageUrl ||
        "";


      let imageHTML;


      if (image) {

        imageHTML = `
          <img
            src="${escapeHTML(image)}"
            alt="${name}"
            onerror="this.style.display='none'; this.parentElement.innerHTML='<div class=&quot;placeholder-image&quot;>🛍️</div>';"
          >
        `;

      } else {

        imageHTML = `
          <div class="placeholder-image">
            🛍️
          </div>
        `;

      }


      return `

        <article class="product-card">

          <div class="product-image">
            ${imageHTML}
          </div>


          <div class="product-content">

            <h3 class="product-name">
              ${name}
            </h3>


            <p class="product-description">
              ${description}
            </p>


            <div class="product-price">
              ${price}
            </div>


            <div class="product-actions">

              <button
                class="btn btn-details"
                onclick="showDetails(${originalIndex})">
                Details
              </button>


              <button
                class="btn btn-cart"
                onclick="addToCart(${originalIndex})">
                Add to Cart
              </button>

            </div>

          </div>

        </article>

      `;

    })
    .join("");

}


/* ---------------------------------------------------------
   ADD TO CART
   --------------------------------------------------------- */

function addToCart(index) {

  const existing =
    cart.find(item => item.index === index);


  if (existing) {

    existing.qty++;

  } else {

    cart.push({
      index: index,
      qty: 1
    });

  }


  updateCart();

  showToast("Product added to cart!");

}


/* ---------------------------------------------------------
   UPDATE CART
   --------------------------------------------------------- */

function updateCart() {

  const count =
    cart.reduce(
      (total, item) => total + item.qty,
      0
    );


  document.getElementById("cartCount")
    .textContent = count;


  renderCart();

}


/* ---------------------------------------------------------
   RENDER CART
   --------------------------------------------------------- */

function renderCart() {

  const container =
    document.getElementById("cartItems");


  if (cart.length === 0) {

    container.innerHTML = `
      <div class="empty">
        <h3>Your cart is empty</h3>
        <p>Add some products to continue and checkout.</p>
      </div>
    `;


    document.getElementById("cartTotal")
      .textContent = money(0);

    return;

  }


  let total = 0;


  container.innerHTML = cart
    .map(item => {

      const product =
        store.products[item.index];


      if (!product) return "";


      const price =
        Number(product.price) || 0;


      const lineTotal =
        price * item.qty;


      total += lineTotal;


      return `

        <div class="cart-item">

          <div class="cart-item-top">

            <div>

              <div class="cart-item-name">
                ${escapeHTML(product.name)}
              </div>

              <div class="cart-item-price">
                ${money(price)}
              </div>

            </div>


            <button
              class="remove-item"
              onclick="removeFromCart(${item.index})">
              Remove
            </button>

          </div>


          <div class="quantity-controls">

            <button
              onclick="changeQuantity(${item.index}, -1)">
              −
            </button>


            <span class="quantity">
              ${item.qty}
            </span>


            <button
              onclick="changeQuantity(${item.index}, 1)">
              +
            </button>

          </div>


          <div style="
            margin-top:10px;
            font-weight:700;
            text-align:right;
          ">
            ${money(lineTotal)}
          </div>

        </div>

      `;

    })
    .join("");


  document.getElementById("cartTotal")
    .textContent = money(total);

}


/* ---------------------------------------------------------
   CHANGE QUANTITY
   --------------------------------------------------------- */

function changeQuantity(index, amount) {

  const item =
    cart.find(item => item.index === index);


  if (!item) return;


  item.qty += amount;


  if (item.qty <= 0) {

    cart =
      cart.filter(item =>
        item.index !== index
      );

  }


  updateCart();

}


/* ---------------------------------------------------------
   REMOVE FROM CART
   --------------------------------------------------------- */

function removeFromCart(index) {

  cart =
    cart.filter(item =>
      item.index !== index
    );


  updateCart();

}


/* ---------------------------------------------------------
   OPEN CART
   --------------------------------------------------------- */

function openCart() {

  document.getElementById("cartPanel")
    .classList.add("active");


  document.getElementById("overlay")
    .classList.add("active");

}


/* ---------------------------------------------------------
   CLOSE CART
   --------------------------------------------------------- */

function closeCart() {

  document.getElementById("cartPanel")
    .classList.remove("active");


  document.getElementById("overlay")
    .classList.remove("active");

}


/* ---------------------------------------------------------
   PRODUCT DETAILS
   --------------------------------------------------------- */

function showDetails(index) {

  const product =
    store.products[index];


  if (!product) return;


  document.getElementById("modalTitle")
    .textContent =
      product.name || "Product";


  document.getElementById("modalPrice")
    .textContent =
      money(product.price);


  document.getElementById("modalDescription")
    .textContent =
      product.description ||
      "No description available.";


  const modalImage =
    document.getElementById("modalImage");


  const image =
    product.image ||
    product.imageUrl ||
    "";


  if (image) {

    modalImage.innerHTML = `
      <img
        src="${escapeHTML(image)}"
        alt="${escapeHTML(product.name || "Product")}"
      >
    `;

  } else {

    modalImage.innerHTML = `
      <div
        class="placeholder-image"
        style="
          width:100%;
          height:100%;
          display:flex;
          align-items:center;
          justify-content:center;
        ">
        🛍️
      </div>
    `;

  }


  document.getElementById("modalAddButton")
    .onclick = function() {

      addToCart(index);

      closeDetails();

    };


  document.getElementById("detailsModal")
    .classList.add("active");

}


/* ---------------------------------------------------------
   CLOSE DETAILS
   --------------------------------------------------------- */

function closeDetails() {

  document.getElementById("detailsModal")
    .classList.remove("active");

}


/* ---------------------------------------------------------
   OPEN CHECKOUT
   --------------------------------------------------------- */

function openCheckout() {

  if (cart.length === 0) {

    showToast(
      "Your cart is empty."
    );

    return;

  }


  renderCheckoutSummary();


  document.getElementById("checkoutModal")
    .classList.add("active");

}


/* ---------------------------------------------------------
   CLOSE CHECKOUT
   --------------------------------------------------------- */

function closeCheckout() {

  document.getElementById("checkoutModal")
    .classList.remove("active");

}


/* ---------------------------------------------------------
   CHECKOUT SUMMARY
   --------------------------------------------------------- */

function renderCheckoutSummary() {

  const summary =
    document.getElementById("checkoutSummary");


  let total = 0;


  const lines =
    cart.map(item => {

      const product =
        store.products[item.index];


      const price =
        Number(product.price) || 0;


      const lineTotal =
        price * item.qty;


      total += lineTotal;


      return `

        <div class="summary-line">

          <span>
            ${escapeHTML(product.name)}
            × ${item.qty}
          </span>

          <strong>
            ${money(lineTotal)}
          </strong>

        </div>

      `;

    }).join("");


  summary.innerHTML = `

    ${lines}

    <div class="summary-total">

      <span>Total</span>

      <span>
        ${money(total)}
      </span>

    </div>

  `;

}


/* ---------------------------------------------------------
   SUBMIT ORDER DIRECTLY TO LINKAM
   --------------------------------------------------------- */

async function submitOrder() {
  if (cart.length === 0) {
    showToast("Your cart is empty.");
    return;
  }

  const name = document.getElementById("customerName").value.trim();
  const phone = document.getElementById("customerPhone").value.trim();
  const address = document.getElementById("customerAddress").value.trim();

  if (name.length < 2) return showToast("Please enter your name.");
  if (phone.length < 7) return showToast("Please enter a valid phone number.");
  if (address.length < 5) return showToast("Please enter your delivery address.");
  if (!window.linkamSupabase) return showToast("Ordering is temporarily unavailable. Please try again later.");

  const button = document.querySelector(".checkout-actions .whatsapp-btn");
  if (button) {
    button.disabled = true;
    button.dataset.originalText = button.textContent;
    button.textContent = "Submitting order...";
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const slug = params.get("store");
    const items = cart.map(item => {
      const product = store.products[item.index];
      if (!product || !product.id) throw new Error("A product in your cart is no longer available. Please refresh the store.");
      return { product_id: product.id, quantity: item.qty };
    });

    const { data, error } = await window.linkamSupabase.rpc("create_store_order", {
      p_store_slug: slug,
      p_customer_name: name,
      p_customer_phone: phone,
      p_delivery_address: address,
      p_items: items
    });
    if (error) throw error;

    const orderNumber = typeof data === "string" ? data : "Submitted";
    cart = [];
    updateCart();
    closeCheckout();
    document.getElementById("customerName").value = "";
    document.getElementById("customerPhone").value = "";
    document.getElementById("customerAddress").value = "";

    const success = document.getElementById("orderSuccess");
    success.innerHTML = `<div class="order-success-card"><h2>Order received!</h2><p>Your order number is <strong>${escapeHTML(orderNumber)}</strong>.</p><p>Your order has been sent to the store. The vendor will contact you about confirmation and delivery. <strong>Payment has not been collected through LinkAm yet.</strong></p><button type="button" onclick="document.getElementById('orderSuccess').hidden=true">Continue shopping</button></div>`;
    success.hidden = false;
  } catch (error) {
    console.error("Order submission failed:", error);
    showToast(error.message || "Your order could not be submitted. Please try again.");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = button.dataset.originalText || "Place order →";
    }
  }
}


/* ---------------------------------------------------------
   EMPTY STORE
   --------------------------------------------------------- */

function showEmptyStore() {

  document.getElementById("headerStoreName")
    .textContent = "Store";


  document.getElementById("heroStoreName")
    .textContent = "Store not found";


  document.getElementById("products")
    .innerHTML = `

      <div
        class="empty"
        style="grid-column:1/-1;">

        <h3>
          This store link is invalid
        </h3>

        <p>
          Please ask the vendor for a new LinkAm store link.
        </p>

      </div>

    `;

}


/* ---------------------------------------------------------
   TOAST
   --------------------------------------------------------- */

function showToast(message) {

  const toast =
    document.getElementById("toast");


  toast.textContent = message;


  toast.classList.add("show");


  setTimeout(() => {

    toast.classList.remove("show");

  }, 2500);

}


/* ---------------------------------------------------------
   CLOSE MODALS WHEN CLICKING OUTSIDE
   --------------------------------------------------------- */

document.getElementById("detailsModal")
  .addEventListener("click", function(event) {

    if (event.target === this) {

      closeDetails();

    }

  });


document.getElementById("checkoutModal")
  .addEventListener("click", function(event) {

    if (event.target === this) {

      closeCheckout();

    }

  });


/* ---------------------------------------------------------
   INITIALIZATION OF STORE 
   --------------------------------------------------------- */

loadStoreData();

//==============================================================================================================