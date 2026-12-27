
(() => {
  const $ = id => document.getElementById(id);
  const client = () => window.linkamSupabase;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));

  const notice = (id, message, kind = "") => {
    const el = $(id);
    el.textContent = message;
    el.className = "notice" + (kind ? " " + kind : "");
  };

  // Approval toast notification
  let toastTimer;

  const showToast = message => {
    const toast = $("approvalToast");
    if (!toast) return;

    window.clearTimeout(toastTimer);

    toast.textContent = message;
    toast.hidden = false;

    requestAnimationFrame(() => toast.classList.add("is-visible"));

    toastTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");

      window.setTimeout(() => {
        toast.hidden = true;
      }, 220);
    }, 4500);
  };

  async function signIn() {
    if (!client()) {
      return notice(
        "authStatus",
        window.linkamSupabaseError || "Supabase is unavailable.",
        "error"
      );
    }

    const { error } = await client().auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value
    });

    if (error) notice("authStatus", error.message, "error");
    else await checkAdmin();
  }

  async function checkAdmin() {
    const { data, error } = await client().auth.getSession();

    if (error) return notice("authStatus", error.message, "error");

    const user = data.session?.user;

    if (!user) {
      $("authFields").hidden = false;
      $("signedInPanel").hidden = true;
      $("adminPanel").hidden = true;
      $("directoryPanel").hidden = true;

      return notice(
        "authStatus",
        "Sign in with an authorised LinkAm admin account."
      );
    }

    $("authFields").hidden = true;
    $("signedInPanel").hidden = false;
    $("signedInEmail").textContent = user.email || "Signed in";

    const { data: membership, error: membershipError } =
      await client()
        .from("linkam_admins")
        .select("user_id")
        .eq("user_id", user.id)
        .maybeSingle();

    if (membershipError) {
      return notice(
        "authStatus",
        "Could not verify admin access: " + membershipError.message,
        "error"
      );
    }

    if (!membership) {
      $("adminPanel").hidden = true;
      $("directoryPanel").hidden = true;

      return notice(
        "authStatus",
        "This account is signed in but is not authorised as a LinkAm admin.",
        "error"
      );
    }

    $("adminPanel").hidden = false;
    $("directoryPanel").hidden = false;

    notice("authStatus", "Admin access verified.", "success");

    await Promise.all([
      loadApplications(),
      loadDirectory()
    ]);
  }

  async function loadApplications() {
    notice("applicationsStatus", "Loading applications...");

    const { data, error } = await client()
      .from("delivery_partner_applications")
      .select(
        "id,business_name,contact_name,phone,website,description,logo_url,service_types,vehicle_types,coverage_areas,status,admin_note,created_at"
      )
      .order("created_at", { ascending: false });

    if (error) {
      return notice("applicationsStatus", error.message, "error");
    }

    if (!data?.length) {
      $("applicationsList").innerHTML = "";
      return notice(
        "applicationsStatus",
        "No delivery partner applications yet."
      );
    }

    notice(
      "applicationsStatus",
      data.length + " application(s)."
    );

    $("applicationsList").innerHTML = data.map(app => `
      <article class="item">
        <div class="item-head">
          <div>
            <h3>${esc(app.business_name)}</h3>
            <p class="muted">
              ${esc(app.contact_name)} · ${esc(app.phone)}
            </p>
          </div>

          <span class="application-status status-${esc(
            String(app.status || "").toLowerCase()
          )}">
            ${esc(app.status)}
          </span>
        </div>

        ${app.logo_url ? `
          <p>
            <img
              src="${esc(app.logo_url)}"
              alt="${esc(app.business_name)} logo"
              style="width:76px;height:76px;object-fit:contain;border:1px solid #e1e9e3;border-radius:10px;padding:6px"
            >
          </p>
        ` : ""}

        <p>${esc(app.description || "No description provided.")}</p>

        <p>
          <strong>Services:</strong>
          ${esc((app.service_types || []).join(", ") || "Not specified")}
        </p>

        <p>
          <strong>Vehicles:</strong>
          ${esc((app.vehicle_types || []).join(", ") || "Not specified")}
        </p>

        <p>
          <strong>Coverage:</strong>
          ${esc((app.coverage_areas || []).join(", ") || "Not specified")}
        </p>

        ${app.website ? `
          <p>
            <a href="${esc(app.website)}" target="_blank" rel="noopener noreferrer">
              Business website
            </a>
          </p>
        ` : ""}

        <label>
          Admin note
          <textarea data-note="${esc(app.id)}" rows="2">${esc(app.admin_note || "")}</textarea>
        </label>

        <div class="actions">
          <button class="button" data-review="approved" data-id="${esc(app.id)}">
            Approve
          </button>

          <button class="button secondary" data-review="rejected" data-id="${esc(app.id)}">
            Reject
          </button>

          <button class="button warning" data-review="suspended" data-id="${esc(app.id)}">
            Suspend
          </button>
        </div>
      </article>
    `).join("");
  }

  // Review and approve delivery partner applications
  async function reviewApplication(id, status) {
    const noteField = document.querySelector(
      `[data-note="${CSS.escape(id)}"]`
    );

    const applicationCard = noteField?.closest(".item");

    const businessName =
      applicationCard?.querySelector("h3")?.textContent?.trim() ||
      "the delivery partner";

    const { data: userData } = await client().auth.getUser();

    const { error } = await client()
      .from("delivery_partner_applications")
      .update({
        status,
        admin_note: noteField?.value.trim() || null,
        reviewed_by: userData.user?.id || null,
        reviewed_at: new Date().toISOString()
      })
      .eq("id", id);

    if (error) {
      alert("Could not update application: " + error.message);
    } else {
      if (status === "approved") {
        showToast(
          "You have approved " + businessName + " successfully!"
        );

        notice(
          "applicationsStatus",
          businessName + " has been approved successfully.",
          "success"
        );
      } else {
        notice(
          "applicationsStatus",
          "Application updated: " + status + ".",
          "success"
        );
      }

      await Promise.all([
        loadApplications(),
        loadDirectory()
      ]);
    }
  }

  async function loadDirectory() {
    const { data, error } = await client()
      .from("delivery_companies")
      .select("id,name,source_type,is_active,website")
      .order("name");

    if (error) {
      return notice("directoryStatus", error.message, "error");
    }

    $("directoryList").innerHTML = (data || []).map(company => `
      <article class="item compact">
        <div class="item-head">
          <div>
            <h3>${esc(company.name)}</h3>
            <p class="muted">
              ${esc(company.source_type.replace("_", " "))}
            </p>
          </div>

          <span class="status">
            ${company.is_active ? "Active" : "Inactive"}
          </span>
        </div>

        ${company.website ? `
          <p>
            <a href="${esc(company.website)}" target="_blank" rel="noopener noreferrer">
              Website
            </a>
          </p>
        ` : ""}

        <button
          class="button secondary"
          data-toggle-company="${esc(company.id)}"
          data-active="${company.is_active ? "true" : "false"}"
        >
          ${company.is_active ? "Deactivate" : "Reactivate"}
        </button>
      </article>
    `).join("");
  }

  async function addCompany(event) {
    event.preventDefault();

    const { error } = await client()
      .from("delivery_companies")
      .insert({
        name: $("companyName").value.trim(),
        website: $("companyWebsite").value.trim() || null,
        description: $("companyDescription").value.trim() || null,
        source_type: "admin_added",
        is_active: true
      });

    if (error) {
      return notice("directoryStatus", error.message, "error");
    }

    $("companyForm").reset();

    notice(
      "directoryStatus",
      "Company added to the shared directory.",
      "success"
    );

    await loadDirectory();
  }

  async function toggleCompany(id, currentlyActive) {
    const { error } = await client()
      .from("delivery_companies")
      .update({
        is_active: !currentlyActive,
        updated_at: new Date().toISOString()
      })
      .eq("id", id);

    if (error) {
      notice("directoryStatus", error.message, "error");
    } else {
      await loadDirectory();
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("signInBtn").addEventListener("click", signIn);

    $("signOutBtn").addEventListener("click", async () => {
      await client().auth.signOut();
      await checkAdmin();
    });

    $("refreshBtn").addEventListener("click", () =>
      Promise.all([
        loadApplications(),
        loadDirectory()
      ])
    );

    $("companyForm").addEventListener("submit", addCompany);

    $("applicationsList").addEventListener("click", event => {
      const button = event.target.closest("[data-review]");

      if (button) {
        reviewApplication(
          button.dataset.id,
          button.dataset.review
        );
      }
    });

    $("directoryList").addEventListener("click", event => {
      const button = event.target.closest("[data-toggle-company]");

      if (button) {
        toggleCompany(
          button.dataset.toggleCompany,
          button.dataset.active === "true"
        );
      }
    });

    if (!client()) {
      notice(
        "authStatus",
        window.linkamSupabaseError || "Supabase is unavailable.",
        "error"
      );
    } else {
      client().auth.getSession().then(checkAdmin);
    }
  });
})();
