/* ============================================================================
   app.js
   The shell: routing and sidebar wiring. This is the file that replaces

       pg = st.navigation([home_page, PCA_page, LDA_page])
       pg.run()

   from v2_main.py.

   Routing is hash based (#/pca) rather than path based. That is deliberate:
   GitHub Pages serves static files with no rewrite rules, so /pca would 404
   on refresh, whereas #/pca never leaves index.html. It is also the only form
   that survives being opened straight from disk with file://.
   ========================================================================= */

(function () {
    "use strict";

    /* Matches st.Page(..., title=..., icon=...) from v2_main.py */
    var ROUTES = [
        { id: "home", hash: "#/home", title: "Home", icon: "🏠", page: HomePage },
        { id: "pca", hash: "#/pca", title: "PCA Analysis", icon: "📊", page: PCAPage },
        { id: "lda", hash: "#/lda", title: "LDA Analysis", icon: "📈", page: LDAPage }
    ];

    var BASE_TITLE = "PCA & LDA Analysis";

    var pageEl, appEl;

    function routeFor(hash) {
        for (var i = 0; i < ROUTES.length; i++) {
            if (ROUTES[i].hash === hash) return ROUTES[i];
        }
        return ROUTES[0];
    }

    function buildSidebar() {
        var nav = document.querySelector(".sidebar__nav");
        ROUTES.forEach(function (route) {
            nav.appendChild(UI.h("a.navlink", {
                href: route.hash,
                "data-route": route.id
            }, [
                UI.h("span.navlink__icon", { text: route.icon, "aria-hidden": "true" }),
                UI.h("span.navlink__text", { text: route.title })
            ]));
        });
    }

    function markActive(route) {
        var links = document.querySelectorAll(".navlink");
        Array.prototype.forEach.call(links, function (link) {
            var on = link.getAttribute("data-route") === route.id;
            link.classList.toggle("is-active", on);
            if (on) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        });
    }

    function navigate() {
        var route = routeFor(window.location.hash);

        // Drop the previous page's Store subscriptions before its DOM goes away.
        Store.resetListeners();

        UI.clear(pageEl);
        pageEl.classList.remove("is-entering");
        void pageEl.offsetWidth;                 // restart the enter animation
        pageEl.classList.add("is-entering");

        try {
            route.page.render(pageEl);
        } catch (err) {
            // A rendering failure should say so rather than leaving a blank page.
            if (window.console) console.error(err);
            pageEl.appendChild(UI.callout(
                "Something went wrong building this page: " + (err.message || err), "warn"));
        }

        markActive(route);
        document.title = route.id === "home" ? BASE_TITLE : route.title + " · " + BASE_TITLE;
        window.scrollTo({ top: 0, behavior: "auto" });

        // On phones the sidebar overlays the content, so close it after a jump.
        appEl.classList.remove("sidebar-open");
    }

    function wireSidebarToggle() {
        var toggle = document.querySelector(".sidebar-toggle");
        var scrim = document.querySelector(".sidebar-scrim");
        toggle.addEventListener("click", function () {
            appEl.classList.toggle("sidebar-open");
            toggle.setAttribute("aria-expanded", appEl.classList.contains("sidebar-open") ? "true" : "false");
        });
        scrim.addEventListener("click", function () { appEl.classList.remove("sidebar-open"); });
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape") appEl.classList.remove("sidebar-open");
        });
    }

    function boot() {
        appEl = document.querySelector(".app");
        pageEl = document.querySelector(".page");

        buildSidebar();
        wireSidebarToggle();

        window.addEventListener("hashchange", navigate);
        if (!window.location.hash) window.location.replace("#/home");
        navigate();

        // Surface unexpected errors instead of failing silently -- during the
        // trial phase it is much more useful to see what broke.
        window.addEventListener("error", function (e) {
            UI.toast("Unexpected error: " + (e.message || "see the browser console"), "error");
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
})();
