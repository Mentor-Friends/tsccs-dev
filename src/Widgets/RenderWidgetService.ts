import { BaseUrl, BuilderStatefulWidget, BuildWidgetFromId, Concept, DATAID, FreeschemaQuery, GetRelation, SchemaQuery, SchemaQueryListener, SearchLinkMultipleAll, SearchQuery, StatefulWidget, WidgetTree } from "../app";
import { ckeditorCSS } from "../Constants/ckeditorCSS";
import { COMPOSITIONS } from "../Constants/page.const";
import { DataCache } from "./CacheWidget.service";
import { normalizeCSS } from "./NormalizeStyles.service";
import { applyPageProperties } from "./RenderPage.service";
import { initializeLibraries } from "./RenderWidgetLibrary.service";
import { BuildWidgetFromCache, BuildWidgetFromIdForLatest, BuildWidgetFromIdForRecent, GetWidgetForTree } from "./WidgetBuild";

/**
 * Optional render behaviour for {@link renderLatestWidget} and {@link materializeWidget}.
 */
export type WidgetRenderOptions = {
  /**
   * The attach node already holds server-rendered HTML for this widget (the page cache that the
   * cache server writes into #app). Rendering normally clears that HTML first and rebuilds the page
   * widget by widget, so visitors see the page blank out and then jump while it rebuilds
   * (PageSpeed on databn.com: CLS 0.60 to 0.75, 1,980 ms LCP render delay on mobile).
   *
   * With this option the server HTML stays on screen, in a snapshot positioned exactly where it
   * was, while the live widgets build hidden underneath. Both swap in a single frame when the
   * render finishes. Images the server HTML marked `loading="lazy"` stay lazy in the live render.
   */
  preserveServerHtml?: boolean;
};

type ServerSnapshot = {
  lazyImageSources: Set<string>;
  release: () => void;
};

/** The snapshot is released after this long even if the render never settles. */
const SERVER_SNAPSHOT_MAX_MS = 10000;

/**
 * Moves the server-rendered children of `attachNode` into a snapshot that is drawn over the same
 * spot, and hides `attachNode` (keeping its height) while the live render builds into it.
 *
 * The snapshot is appended after #app, so `document.getElementById` and `querySelector` calls in
 * widget code find the live elements first. It copies the class list of `attachNode` so the cached
 * CSS, which is scoped to that class, still applies to it.
 */
function holdServerSnapshot(attachNode: HTMLElement): ServerSnapshot | null {
  if (typeof document === "undefined" || !attachNode?.isConnected || !attachNode.firstElementChild) return null;

  const rect = attachNode.getBoundingClientRect();
  const snapshot = document.createElement("div");
  snapshot.className = attachNode.className;
  snapshot.setAttribute("data-server-snapshot", "");
  snapshot.style.cssText = [
    "position:absolute",
    `top:${rect.top + window.scrollY}px`,
    `left:${rect.left + window.scrollX}px`,
    `width:${rect.width}px`,
    "margin:0",
    "z-index:2147483000",
  ].join(";");

  const lazyImageSources = new Set<string>();
  attachNode.querySelectorAll<HTMLImageElement>('img[loading="lazy"]').forEach((img) => {
    const src = img.getAttribute("src");
    if (src) lazyImageSources.add(src);
  });

  while (attachNode.firstChild) snapshot.appendChild(attachNode.firstChild);
  document.body.appendChild(snapshot);

  const previousVisibility = attachNode.style.visibility;
  const previousMinHeight = attachNode.style.minHeight;
  attachNode.style.visibility = "hidden";
  attachNode.style.minHeight = `${rect.height}px`;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    snapshot.remove();
    attachNode.style.visibility = previousVisibility;
    attachNode.style.minHeight = previousMinHeight;
  };
  const timer = setTimeout(release, SERVER_SNAPSHOT_MAX_MS);

  return { lazyImageSources, release };
}

/**
 * Adds `loading="lazy" decoding="async"` to images in the widget tree whose src the server HTML
 * marked as lazy (below the first screen). The attribute has to be in the HTML string before it is
 * mounted; adding it to a mounted image is too late because the request has already started.
 */
function applyLazyImagesFromSnapshot(tree: WidgetTree, lazyImageSources: Set<string>) {
  if (!lazyImageSources.size || !tree) return;
  if (typeof tree.html === "string") {
    tree.html = tree.html.replace(/<img\b([^>]*)>/gi, (tag: string, attributes: string) => {
      if (/\bloading\s*=/i.test(attributes)) return tag;
      const src = attributes.match(/\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2];
      if (!src || !lazyImageSources.has(src)) return tag;
      const decoding = /\bdecoding\s*=/i.test(attributes) ? "" : ' decoding="async"';
      return `<img loading="lazy"${decoding}${attributes}>`;
    });
  }
  tree.children?.forEach((child: WidgetTree) => applyLazyImagesFromSnapshot(child, lazyImageSources));
}

/**
 * Renders a complete page with its widgets and properties.
 *
 * Fetches page data, applies page-level properties (meta tags, styles), and renders
 * the page body widget. Adds fspage class for styling.
 *
 * @param pageId - The page concept ID to render
 * @param attachNode - DOM element to attach the page to
 * @param props - Optional properties to pass to the page widget
 * @param showDocumentation - Whether to show documentation button
 */
    export async function renderPage(pageId: number, attachNode: HTMLElement, props?: any, showDocumentation?: boolean) {
      //const widgets = await GetRelation(pageId, "the_page_body");
      
      // apply page properties
      const freeschemaQuery = new FreeschemaQuery();
      freeschemaQuery.conceptIds = [pageId];
      freeschemaQuery.inpage = 100;
      freeschemaQuery.outputFormat = DATAID;
      freeschemaQuery.selectors = [
        "the_page_body",
        "the_page_title",
        "the_page_slug",
        "the_page_font_family",
        "the_page_font_size",
        "the_page_width",
        "the_page_type",
        "the_page_meta_title",
        "the_page_meta_description",
        "the_page_meta_keywords",
      ];

      // SchemaQueryListener(freeschemaQuery, "").subscribe(async (data: any) => {
      //   await applyPageProperties(data?.[0]?.data?.[`the_${COMPOSITIONS.PAGE_COMP_NAME}`]);
      // })

      let output:any = await SchemaQuery(freeschemaQuery, "");
      applyPageProperties(output?.[0]?.data?.[`the_${COMPOSITIONS.PAGE_COMP_NAME}`]);
      const fspagePreview = <HTMLElement>document.getElementById("app");
      fspagePreview.classList.add("fspage");

      const stylesOnHead = document.head.querySelectorAll("style#mystyleid");
      Array.from(stylesOnHead).forEach((styleEl) => styleEl.remove());

      if (output?.[0]?.data?.the_page?.the_page_body?.id)
        // await renderWidget(widgets[0].id, attachNode, props);
        await renderLatestWidget(output?.[0]?.data?.the_page?.the_page_body?.id, attachNode, props, showDocumentation);
      else{
        attachNode.innerHTML = '<h4>Invalid or Page doesn\'t exist</h4> ';
        attachNode.appendChild(document.createTextNode(String(pageId)));
      }
    }

/**
 * Imports the latest version of a widget into cache for later rendering.
 *
 * Fetches widget data, builds widget tree, and stores in DataCache.
 * Used for pre-loading widgets before rendering.
 *
 * @param widgetId - The widget origin ID to import
 * @param attachNode - Optional DOM element (for future use)
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button
 * @returns Promise resolving to the widget tree
 */
    export async function importLatestWidget(
      widgetId: number,
      attachNode?: HTMLElement,
      props?: any,
      showDocumentation?: boolean
    ) {
      try {
        let cacheWidget = await BuildWidgetFromIdForLatest(widgetId);
        let latestWidgetId = cacheWidget.mainId;
        let bulkWidgetData = cacheWidget.data;
        const trueBulk = await checkUseLatestWidget(bulkWidgetData, latestWidgetId)
        const widgetTree = await getWidgetBulkFromId(latestWidgetId, [], trueBulk);
        DataCache.cache.set(`wdgt_${latestWidgetId}`, widgetTree);
        console.log("DataCache after, widgetTree -->", DataCache.cache, widgetTree);
        return widgetTree;
      } catch (error: any) {
        console.error(`Error Caught Rendering Widget: ${error}`);
      }
    }


    /**
 * Imports the latest version of a widget into cache for later rendering.
 *
 * Fetches widget data, builds widget tree, and stores in DataCache.
 * Used for pre-loading widgets before rendering.
 *
 * @param widgetId - The widget origin ID to import
 * @param attachNode - Optional DOM element (for future use)
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button
 * @returns Promise resolving to the widget tree
 */
    export async function importRecentWidget(
      widgetId: number,
      attachNode?: HTMLElement,
      props?: any,
      showDocumentation?: boolean
    ) {
      try {
        let cacheWidget = await BuildWidgetFromIdForRecent(widgetId);
        let latestWidgetId = cacheWidget.mainId;
        let bulkWidgetData = cacheWidget.data;
        const trueBulk = await checkUseLatestWidget(bulkWidgetData, latestWidgetId)
        const widgetTree = await getWidgetBulkFromId(latestWidgetId, [], trueBulk);
        return widgetTree;
      } catch (error: any) {
        console.error(`Error Caught Rendering Widget: ${error}`);
      }
    }

/**
 * Renders a previously imported widget from cache.
 *
 * Retrieves widget tree from DataCache and renders it to the DOM.
 * Must call importLatestWidget() first to populate cache.
 *
 * @param widgetId - The widget origin ID to render
 * @param attachNode - DOM element to attach the widget to
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button
 * @returns Promise resolving to the rendered widget instance
 */
    export async function renderImportedWidget(
      widgetId: number,
      attachNode: HTMLElement,
      props?: any,
      showDocumentation?: boolean
    ) {
      let cacheWidget = await BuildWidgetFromIdForLatest(widgetId);
      let latestWidgetId = cacheWidget.mainId;
      console.log("renderImportedWidget latestWidgetId, DataCache.cache -->", latestWidgetId, DataCache.cache);
      const widgetTree = DataCache.cache.get(`wdgt_${latestWidgetId}`);
      console.log("renderImportedWidget widgetTree -->", widgetTree);
      if (!widgetTree.name) {
        attachNode.innerHTML = "<h4>Invalid or Widget doesn't exist</h4>";
        attachNode.appendChild(document.createTextNode(String(widgetId)));
        return;
      }
      const appElement = attachNode;
      await initializeLibraries(widgetTree);
      const newWidget = await convertWidgetTreeToWidget(
        widgetTree,
        appElement,
        undefined,
        props
      );
      const generateRandomString = () =>
        Array.from(
          { length: 32 },
          () => "abcdef"[Math.floor(Math.random() * 6)]
        ).join("");
      const randomStr = generateRandomString();
      attachNode.classList.add(`${randomStr}`);
      attachNode.style.position = "relative";
      
      // add newWidget css to the page
      const style = document.createElement("style");
      style.id = "mystyleid";
      style.classList.add("mftsccs-css");
      const finalCSS = `
        .${randomStr} {
          ${widgetTree.css + newWidget.css + ckeditorCSS} 
        }
      `;
      const normalizedCSS = (await normalizeCSS(finalCSS)) || "";
      style.innerHTML = normalizedCSS;
      document.head.appendChild(style);

      // library
      if (widgetTree.children.length) {
        widgetTree?.children.forEach((childWidget: WidgetTree) => {
          const childWidgetLibrary = childWidget?.library;
          if (
            childWidgetLibrary?.css?.length ||
            childWidgetLibrary?.js.length
          ) {
            initializeLibraries(childWidget);
          }
        });
      }

      //attachNode.appendChild(style);
      // document.head.appendChild(style);
      // add newWidget js to the page
      // const script = document.createElement("script");
      // script.innerHTML = widgetTree.js;
      // appElement.appendChild(script);

      if (showDocumentation) {
        const widgetDetailOptionsEl = document.createElement("div");
        widgetDetailOptionsEl.id = "widget-details";
        widgetDetailOptionsEl.innerHTML = "";
        widgetDetailOptionsEl.innerHTML = `
        <button class="widget-documentation-btn" widget-id="${
          widgetTree?.origin || widgetTree?.widgetId
        }" class="d-flex align-items-center gap-1" title="Documentation">
          <svg xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision" text-rendering="geometricPrecision" image-rendering="optimizeQuality" fill-rule="evenodd" clip-rule="evenodd" viewBox="0 0 441 512.02"><path d="M324.87 279.77c32.01 0 61.01 13.01 82.03 34.02 21.09 21 34.1 50.05 34.1 82.1 0 32.06-13.01 61.11-34.02 82.11l-1.32 1.22c-20.92 20.29-49.41 32.8-80.79 32.8-32.06 0-61.1-13.01-82.1-34.02-21.01-21-34.02-50.05-34.02-82.11s13.01-61.1 34.02-82.1c21-21.01 50.04-34.02 82.1-34.02zM243.11 38.08v54.18c.99 12.93 5.5 23.09 13.42 29.85 8.2 7.01 20.46 10.94 36.69 11.23l37.92-.04-88.03-95.22zm91.21 120.49-41.3-.04c-22.49-.35-40.21-6.4-52.9-17.24-13.23-11.31-20.68-27.35-22.19-47.23l-.11-1.74V25.29H62.87c-10.34 0-19.75 4.23-26.55 11.03-6.8 6.8-11.03 16.21-11.03 26.55v336.49c0 10.3 4.25 19.71 11.06 26.52 6.8 6.8 16.22 11.05 26.52 11.05h119.41c2.54 8.79 5.87 17.25 9.92 25.29H62.87c-17.28 0-33.02-7.08-44.41-18.46C7.08 432.37 0 416.64 0 399.36V62.87c0-17.26 7.08-32.98 18.45-44.36C29.89 7.08 45.61 0 62.87 0h173.88c4.11 0 7.76 1.96 10.07 5l109.39 118.34c2.24 2.43 3.34 5.49 3.34 8.55l.03 119.72c-8.18-1.97-16.62-3.25-25.26-3.79v-89.25zm-229.76 54.49c-6.98 0-12.64-5.66-12.64-12.64 0-6.99 5.66-12.65 12.64-12.65h150.49c6.98 0 12.65 5.66 12.65 12.65 0 6.98-5.67 12.64-12.65 12.64H104.56zm0 72.3c-6.98 0-12.64-5.66-12.64-12.65 0-6.98 5.66-12.64 12.64-12.64h142.52c3.71 0 7.05 1.6 9.37 4.15a149.03 149.03 0 0 0-30.54 21.14H104.56zm0 72.3c-6.98 0-12.64-5.66-12.64-12.65 0-6.98 5.66-12.64 12.64-12.64h86.2c-3.82 8.05-6.95 16.51-9.29 25.29h-76.91zm239.61-18.85c7.41 7.43 4.68 18.9-3.05 25.23-7.46 6.01-20.97 8.92-28.68 1.83-7.77-7.23-4.68-18.87 2.76-25.24 7.18-6.05 21.39-9.37 28.97-1.82zm-43.88 95h6.34v-41.33H294.6c0-16.37 30.05-5.74 52.18-11.32v52.65h8.37v17.58h-54.86v-17.58z"/></svg>
        </button>
      `;
        appElement.appendChild(widgetDetailOptionsEl);

        const dialogEl = document.createElement("dialog");
        dialogEl.id = "widget-documentation-preview-modal";
        dialogEl.className = "col-md-8";
        dialogEl.innerHTML = "";
        dialogEl.innerHTML = `
        <div class="widget-documentation-heading">
          <h4>Documentation</h4>
          <button class="close-documentation-button document-preview-close-button" title="Close">
            <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="#e8eaed"><path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"/></svg>
          </button>
        </div>

        <div id="documentation-view" class="ck-content"></div>

        <div class="widget-documentation-footer">
          <button class="document-preview-close-button">Close</button>
        </div>
      `;
        appElement.appendChild(dialogEl);

        const widgetPreviewButtonList = appElement.querySelectorAll(
          ".widget-documentation-btn"
        );
        widgetPreviewButtonList?.forEach((previewButton: any) => {
          previewButton.addEventListener("click", () => {
            // read from the bound button: a click on the inner <svg>/<path> has no widget-id
            const widgetId = previewButton.getAttribute("widget-id");
            openDocumentationPreviewModal(widgetId);
          });
        });

        const prieviewCloseButtonList = appElement.querySelectorAll(
          ".document-preview-close-button"
        );
        prieviewCloseButtonList?.forEach((closeButton: any) => {
          closeButton.addEventListener("click", () => {
            closeModal("widget-documentation-preview-modal");
          });
        });
      }

      // remove class wb-initial-empty from all elements that have it from fspagePreview
      const wbInitialEmpty = appElement.querySelectorAll(".wb-initial-empty");
      wbInitialEmpty.forEach((el) => {
        el.classList.remove("wb-initial-empty");
      }); // add the css for the class fspage-preview
      document
        .querySelectorAll('[onclick="widgetSelected(event)"]')
        .forEach((element) => {
          element.removeAttribute("onclick");
        }); // remove the onclick event from the widget container

      return newWidget;
    }

/**
 * Renders the latest published version of a widget.
 *
 * Fetches and renders the most recent version of a widget by origin ID.
 * Automatically handles "use latest" flag for child widgets.
 *
 * @param widgetId - The widget origin ID to render
 * @param attachNode - DOM element to attach the widget to
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button
 * @param options - Optional render behaviour, see {@link WidgetRenderOptions}
 */
    export async function renderLatestWidget(
      widgetId: number,
      attachNode: HTMLElement,
      props?: any,
      showDocumentation?: boolean,
      options?: WidgetRenderOptions
    ) {
      // try{
      // const widgets = await GetRelation(widgetId, "the_widget_latest");
      // if (widgets?.length == 0)
      //   await renderWidget(widgetId, attachNode, props);
      // else {
      //   const latestWidgetId = widgets?.[0]?.id;
      //   if (latestWidgetId)
      //     await renderWidget(latestWidgetId, attachNode, props);
      //   }
      // }
      // catch (error) {
      //   console.error(`Error Caught Rendering Widget: ${error}`);
      // }

      try {
//         attachNode.innerHTML = `
//   <div style="display: flex; align-items: center; gap: 10px; width: 100%">
//     <div style="
//       width: 20px;
//       height: 20px;
//       border: 3px solid #f3f3f3;
//       border-top: 3px solid #3498db;
//       border-radius: 50%;
//       animation: spin 1s linear infinite;
//     "></div>
//     <span>Please Wait...</span>
//   </div>
  
//   <style>
//     @keyframes spin {
//       0% {
//         transform: rotate(0deg);
//       }
//       100% {
//         transform: rotate(360deg);
//       }
//     }
//   </style>
// `;
        let cacheWidget = await BuildWidgetFromIdForLatest(widgetId);
        let latestWidgetId = cacheWidget.mainId;
        let bulkWidgetData = cacheWidget.data;
        const trueBulk = await checkUseLatestWidget(bulkWidgetData, latestWidgetId)

        return await materializeWidget(latestWidgetId, trueBulk, attachNode, props, showDocumentation, options);
      } catch (error: any) {
        console.error(`Error Caught Rendering Widget: ${error}`);
        attachNode.textContent = `Error: ${error.message}`
      }
    }

/**
 * Renders a specific widget by ID.
 *
 * Fetches widget data and renders the exact version specified (not latest).
 *
 * @param widgetId - The specific widget ID to render
 * @param attachNode - DOM element to attach the widget to
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button
 * @returns Promise resolving to the rendered widget instance
 */
    export async function renderWidget(widgetId: number, attachNode: HTMLElement, props?: any, showDocumentation?: boolean) {
      try {
        const bulkWidget = await BuildWidgetFromId(widgetId);
        let widgetObject = await materializeWidget(widgetId, bulkWidget, attachNode, props, showDocumentation);
        return widgetObject;
      } catch (error) {
        console.error(`Error Caught Rendering Widget: ${error}`);
      }
    }

/**
 * Renders an exact widget version the way a published page renders its widget.
 *
 * Unlike {@link renderWidget}, child widgets marked "use latest" are swapped for their latest
 * version, as {@link renderLatestWidget} does, so an unpublished version renders exactly as it
 * will once published. The version is fetched from the API, not the cache server, so a version
 * saved moments ago renders as saved.
 *
 * Errors are thrown instead of only logged, so a caller (such as a test harness) can tell a
 * failed render from a successful one.
 *
 * @param widgetId - The widget version ID to render
 * @param attachNode - DOM element to attach the widget to
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button (default: false)
 * @param options - Optional render behaviour, see {@link WidgetRenderOptions}
 * @returns Promise resolving to the rendered widget instance
 * @throws When the widget does not exist or does not render
 */
    export async function renderWidgetVersion(
      widgetId: number,
      attachNode: HTMLElement,
      props?: any,
      showDocumentation: boolean = false,
      options?: WidgetRenderOptions
    ) {
      const bulkWidget = await BuildWidgetFromId(widgetId);
      if (!Array.isArray(bulkWidget) || !bulkWidget.length) {
        throw new Error(`Widget ${widgetId} does not exist or could not be loaded`);
      }
      const trueBulk = await checkUseLatestWidget(bulkWidget, widgetId);
      const widgetObject = await materializeWidget(widgetId, trueBulk, attachNode, props, showDocumentation, options);
      if (!widgetObject) {
        throw new Error(`Widget ${widgetId} did not render`);
      }
      return widgetObject;
    }

/**
 * Materializes a widget tree into DOM elements with styles and scripts.
 *
 * Core rendering logic that converts widget data into live DOM, applies styles,
 * initializes libraries, and attaches documentation if enabled.
 *
 * @param widgetId - The widget ID being materialized
 * @param bulkWidget - Bulk widget data from backend
 * @param attachNode - DOM element to attach the widget to
 * @param props - Optional properties to pass to the widget
 * @param showDocumentation - Whether to show documentation button (default: true)
 * @returns Promise resolving to the rendered widget instance
 */
    export async function materializeWidget(widgetId: number, bulkWidget:any, attachNode: HTMLElement, props?: any, showDocumentation: boolean = true, options?: WidgetRenderOptions){
      const snapshot = options?.preserveServerHtml ? holdServerSnapshot(attachNode) : null;
      try {
        return await materializeWidgetInto(widgetId, bulkWidget, attachNode, props, showDocumentation, snapshot);
      } finally {
        snapshot?.release();
      }
    }

    async function materializeWidgetInto(widgetId: number, bulkWidget:any, attachNode: HTMLElement, props: any, showDocumentation: boolean, snapshot: ServerSnapshot | null){
      const widgetTree = await getWidgetBulkFromId(widgetId,[], bulkWidget);
      if (snapshot) applyLazyImagesFromSnapshot(widgetTree, snapshot.lazyImageSources);
      console.log("this is the widget tree", widgetTree);
      if (!widgetTree.name) {
        attachNode.innerHTML = '<h4>Invalid or Widget doesn\'t exist</h4>';
        attachNode.appendChild(document.createTextNode(String(widgetId)));
        return 
      }
      const appElement = attachNode;
      await initializeLibraries(widgetTree);
      const newWidget = await convertWidgetTreeToWidget(
      // await convertWidgetTreeToWidget(
        widgetTree,
        appElement,
        undefined,
        props
      );
      const generateRandomString = () => 
  Array.from({ length: 32 }, () => 'abcdef'[Math.floor(Math.random() * 6)]).join('')
      const randomStr = generateRandomString()
      attachNode.classList.add(`${randomStr}`);
      attachNode.style.position = "relative";
      // add newWidget css to the page
      const style = document.createElement("style");
      style.id = "mystyleid";
      style.classList.add("mftsccs-css");
      const finalCSS = `
        .${randomStr} {
          ${widgetTree.css + newWidget.css + ckeditorCSS} 
        }
      `
      const normalizedCSS = await normalizeCSS(finalCSS) || '';
      style.innerHTML = normalizedCSS;
      /*
      style.innerHTML = `
  .${randomStr} {
    ${widgetTree.css + newWidget.css + ckeditorCSS} 
  }
`;
*/

  // library

  if (widgetTree.children.length) {
    widgetTree?.children.forEach((childWidget: WidgetTree) => {
      const childWidgetLibrary = childWidget?.library
      if (childWidgetLibrary?.css?.length || childWidgetLibrary?.js.length) {
        initializeLibraries(childWidget)
      }
    })
  }

      //attachNode.appendChild(style);
      document.head.appendChild(style);
      // add newWidget js to the page
      const script = document.createElement("script");
      script.innerHTML = widgetTree.js;
      appElement.appendChild(script);

    if (showDocumentation) {
      const widgetDetailOptionsEl = document.createElement("div");
      widgetDetailOptionsEl.id = "widget-details";
      widgetDetailOptionsEl.innerHTML = "";
      widgetDetailOptionsEl.innerHTML = `
        <button class="widget-documentation-btn" widget-id="${widgetTree?.origin || widgetTree?.widgetId}" class="d-flex align-items-center gap-1" title="Documentation">
          <svg xmlns="http://www.w3.org/2000/svg" shape-rendering="geometricPrecision" text-rendering="geometricPrecision" image-rendering="optimizeQuality" fill-rule="evenodd" clip-rule="evenodd" viewBox="0 0 441 512.02"><path d="M324.87 279.77c32.01 0 61.01 13.01 82.03 34.02 21.09 21 34.1 50.05 34.1 82.1 0 32.06-13.01 61.11-34.02 82.11l-1.32 1.22c-20.92 20.29-49.41 32.8-80.79 32.8-32.06 0-61.1-13.01-82.1-34.02-21.01-21-34.02-50.05-34.02-82.11s13.01-61.1 34.02-82.1c21-21.01 50.04-34.02 82.1-34.02zM243.11 38.08v54.18c.99 12.93 5.5 23.09 13.42 29.85 8.2 7.01 20.46 10.94 36.69 11.23l37.92-.04-88.03-95.22zm91.21 120.49-41.3-.04c-22.49-.35-40.21-6.4-52.9-17.24-13.23-11.31-20.68-27.35-22.19-47.23l-.11-1.74V25.29H62.87c-10.34 0-19.75 4.23-26.55 11.03-6.8 6.8-11.03 16.21-11.03 26.55v336.49c0 10.3 4.25 19.71 11.06 26.52 6.8 6.8 16.22 11.05 26.52 11.05h119.41c2.54 8.79 5.87 17.25 9.92 25.29H62.87c-17.28 0-33.02-7.08-44.41-18.46C7.08 432.37 0 416.64 0 399.36V62.87c0-17.26 7.08-32.98 18.45-44.36C29.89 7.08 45.61 0 62.87 0h173.88c4.11 0 7.76 1.96 10.07 5l109.39 118.34c2.24 2.43 3.34 5.49 3.34 8.55l.03 119.72c-8.18-1.97-16.62-3.25-25.26-3.79v-89.25zm-229.76 54.49c-6.98 0-12.64-5.66-12.64-12.64 0-6.99 5.66-12.65 12.64-12.65h150.49c6.98 0 12.65 5.66 12.65 12.65 0 6.98-5.67 12.64-12.65 12.64H104.56zm0 72.3c-6.98 0-12.64-5.66-12.64-12.65 0-6.98 5.66-12.64 12.64-12.64h142.52c3.71 0 7.05 1.6 9.37 4.15a149.03 149.03 0 0 0-30.54 21.14H104.56zm0 72.3c-6.98 0-12.64-5.66-12.64-12.65 0-6.98 5.66-12.64 12.64-12.64h86.2c-3.82 8.05-6.95 16.51-9.29 25.29h-76.91zm239.61-18.85c7.41 7.43 4.68 18.9-3.05 25.23-7.46 6.01-20.97 8.92-28.68 1.83-7.77-7.23-4.68-18.87 2.76-25.24 7.18-6.05 21.39-9.37 28.97-1.82zm-43.88 95h6.34v-41.33H294.6c0-16.37 30.05-5.74 52.18-11.32v52.65h8.37v17.58h-54.86v-17.58z"/></svg>
        </button>
      `;
      appElement.appendChild(widgetDetailOptionsEl);

      const dialogEl = document.createElement("dialog");
      dialogEl.id = "widget-documentation-preview-modal";
      dialogEl.className = "col-md-8";
      dialogEl.innerHTML = "";
      dialogEl.innerHTML = `
        <div class="widget-documentation-heading">
          <h4>Documentation</h4>
          <button class="close-documentation-button document-preview-close-button" title="Close">
            <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="#e8eaed"><path d="m256-200-56-56 224-224-224-224 56-56 224 224 224-224 56 56-224 224 224 224-56 56-224-224-224 224Z"/></svg>
          </button>
        </div>

        <!-- <div id="documentation-preview" class="ck-content"></div> -->
        <div id="documentation-view" class="ck-content"></div>

        <div class="widget-documentation-footer">
          <button class="document-preview-close-button">Close</button>
        </div>
      `;
      appElement.appendChild(dialogEl);

      const widgetPreviewButtonList = appElement.querySelectorAll(
        ".widget-documentation-btn"
      );
      widgetPreviewButtonList?.forEach((previewButton: any) => {
        previewButton.addEventListener("click", () => {
          // read from the bound button: a click on the inner <svg>/<path> has no widget-id
          const widgetId = previewButton.getAttribute('widget-id');
          openDocumentationPreviewModal(widgetId);
        });
      });

      const prieviewCloseButtonList = appElement.querySelectorAll(
        ".document-preview-close-button"
      );
      prieviewCloseButtonList?.forEach((closeButton: any) => {
        closeButton.addEventListener("click", () => {
          closeModal("widget-documentation-preview-modal");
        });
      });
    }

      // remove class wb-initial-empty from all elements that have it from fspagePreview
      const wbInitialEmpty = appElement.querySelectorAll(".wb-initial-empty");
      wbInitialEmpty.forEach((el) => {
        el.classList.remove("wb-initial-empty");
      }); // add the css for the class fspage-preview
      document
        .querySelectorAll('[onclick="widgetSelected(event)"]')
        .forEach((element) => {
          element.removeAttribute("onclick");
        }); // remove the onclick event from the widget container

      return newWidget;

    }

/**
 * Recursively processes widget tree to handle "use latest" child widgets.
 *
 * @param mainWidget - The main widget to process
 * @param outputBulk - Array to collect processed widget data
 */
    async function createBulkWidgetRecursive(mainWidget: any, outputBulk: any[]) {
      const childWidgets = mainWidget?.data?.the_widget?.the_widget_s_child;
      outputBulk.push(mainWidget);
      if (childWidgets && childWidgets.length) {
        // Every child subtree is resolved at the same time. Resolving them one after another made
        // each "use latest" fetch wait for all the fetches before it (14 sequential
        // get-latest-widget calls on databn.com). Each subtree collects into its own list and the
        // lists are joined in child order, so outputBulk has the same order as before.
        const subtrees = await Promise.all(childWidgets.map(async (childWidget: any) => {
          let originIdOfChildWidget =
            childWidget?.data.the_child_widget?.the_child_widget_info?.data
              ?.the_widget?.the_widget_root?.id;
          const useLatest = childWidget?.data?.the_child_widget
            ?.the_child_widget_use_latest?.data
            ? true
            : false;
            originIdOfChildWidget = Number(originIdOfChildWidget) || false
          let validChildWid: any|null = null
          if (useLatest && originIdOfChildWidget) {
            const validChildWidBulkData = await BuildWidgetFromIdForLatest(originIdOfChildWidget);
            // Concurrent requests for the same widget share one result object, so each child gets
            // its own copy: sChildId below must stay per child, as it was when requests ran in turn.
            const latestWidget = validChildWidBulkData?.data?.[0];
            validChildWid = latestWidget ? { ...latestWidget } : [];
            validChildWid.useLatest = true;
            childWidget.data.the_child_widget.the_child_widget_info = validChildWid;
          } 
          childWidget.data.the_child_widget.the_child_widget_info.sChildId = childWidget.id
          const subtree: any[] = [];
          await createBulkWidgetRecursive(childWidget.data.the_child_widget.the_child_widget_info, subtree);
          return subtree;
        }));
        subtrees.forEach((subtree) => outputBulk.push(...subtree));
      }
    }

/**
 * Checks and resolves "use latest" flags for all child widgets in bulk data.
 *
 * @param bulkData - Bulk widget data array
 * @param mainWidgetId - The main widget ID to start from
 * @returns Promise resolving to processed bulk data array
 */
    async function checkUseLatestWidget(bulkData: any, mainWidgetId: number) {
      const outputBulk : any[] = []
      const bulkDataArray: any[] = [...bulkData];
      try {      
        const mainWidget = bulkDataArray.find(
          (widget) => widget.id === mainWidgetId
        );
        await createBulkWidgetRecursive(mainWidget, outputBulk);
      } catch (error) {
        console.error("convert to real bulk error", error)
      }
      
      return outputBulk;
    }

/**
 * Fetches and builds a complete widget tree from a widget ID.
 *
 * @param widgetId - The widget ID to fetch
 * @param visitedWidgets - Array to track visited widgets (prevents cycles)
 * @param token - Optional authentication token
 * @returns Promise resolving to the widget tree
 */
      export async function getWidgetFromId(widgetId: number,
        visitedWidgets: number[] = [],
        token: string = ""){
        let bulkWidget = await BuildWidgetFromId(widgetId);
          const trueBulk = await checkUseLatestWidget(bulkWidget, widgetId);
          // console.log("before", bulkWidget, "after", trueBulk)
          const widgetTree = await getWidgetBulkFromId(widgetId,[], trueBulk);
          // const widgetTree = await getWidgetBulkFromId(widgetId,[], bulkWidget);
          return widgetTree;
      }

    /**
     * Builds a complete widget tree from bulk widget data.
     *
     * Recursively processes widget hierarchy including children, custom functions,
     * libraries, and lifecycle hooks to create a full WidgetTree structure.
     *
     * @param widgetId - The widget ID to build tree for
     * @param visitedWidgets - Array tracking visited widgets to prevent cycles
     * @param bulkWidget - Bulk widget data from backend
     * @param token - Optional authentication token
     * @returns Promise resolving to the complete widget tree
     */
    // async function getWidgetFromId(
    //   widgetId: number,
    //   visitedWidgets: number[] = [],
    //   token: string = ""
    // ) {
    //   try {
    //     const widgetNode = new WidgetTree();
    //     const output: any = await getWidgetCodeFromId(widgetId, token);
    //     visitedWidgets.push(widgetId);
  
    //     const widgetInfo = output?.data?.the_widget;
    //     widgetNode.name = widgetInfo?.the_widget_name?.[0]?.data?.the_name;
    //     widgetNode.html = widgetInfo?.the_widget_html?.[0]?.data?.the_html;
    //     widgetNode.css = widgetInfo?.the_widget_css?.[0]?.data?.the_css;
    //     widgetNode.js = widgetInfo?.the_widget_js?.[0]?.data?.the_js;
    //     widgetNode.origin = Number(
    //       widgetInfo?.the_widget_origin?.[0]?.data?.the_originid
    //     );
    //     widgetNode.version =
    //       widgetInfo?.the_widget_version?.[0]?.data?.the_version;
    //     widgetNode.clean = widgetInfo?.the_widget_clean?.[0]?.data?.the_clean;
    //     widgetNode.timestamp =
    //       widgetInfo?.the_widget_timestamp?.[0]?.data?.the_timestamp;
    //     widgetNode.id = output.id;
    //     const widgetTypeValue = widgetInfo?.the_widget_type?.[0]?.data?.the_type;
    //     if (widgetTypeValue == "null" || widgetTypeValue == null) {
    //       widgetNode.type = "the_element_name";
    //     } else {
    //       widgetNode.type = widgetTypeValue;
    //     }
    //     widgetNode.after_render =
    //       widgetInfo?.the_widget_after_render?.[0]?.data?.the_after_render;
  
    //     widgetNode.before_render =
    //       widgetInfo?.the_widget_before_render?.[0]?.data?.the_before_render;
  
    //     widgetNode.update = widgetInfo?.the_widget_update?.[0]?.data?.the_update;
    //     widgetNode.widgetId = widgetId;
    //     widgetNode.mount_child =
    //       widgetInfo?.the_widget_mount_child?.[0]?.data?.the_mount_child;
    //     const childWidgets = widgetInfo?.the_widget_s_child;
    //     // if there are children present in the widget then convert the children to widget and put it inside of the tree.
    //     if (childWidgets?.length) {
    //       for (let i = 0; i < childWidgets.length; i++) {
    //         const childWidgetId =
    //           childWidgets[i]?.data.the_child_widget?.the_child_widget_info?.[0]
    //             ?.id ||
    //           childWidgets[i]?.data.the_child_widget?.the_child_widget_parent?.[0]
    //             ?.data?.the_parent;
    //         const childWidget: WidgetTree = await getWidgetFromId(
    //           childWidgetId,
    //           visitedWidgets,
    //           token
    //         );
    //         const childWidgetTypeValue =
    //           childWidgets[i]?.data?.the_child_widget?.the_child_widget_type?.[0]
    //             ?.data?.the_type;
    //         const childWidgetWrapperId =
    //           childWidgets[i]?.data?.the_child_widget
    //             ?.the_child_widget_wrapper?.[0]?.data?.the_wrapper;
    //         if (childWidgetTypeValue == "null" || childWidgetTypeValue == null) {
    //           childWidget.type = "the_element_name";
    //         } else {
    //           childWidget.type = childWidgetTypeValue;
    //         }
    //         childWidget.wrapper = childWidgetWrapperId;
    //         widgetNode.children.push(childWidget);
    //       }
    //     }
    //     return widgetNode;
    //   } catch (ex) {
    //     console.error("error", ex);
    //     throw ex;
    //   }
    // }


    export async function getWidgetBulkFromId(
      widgetId: number,
      visitedWidgets: number[] = [],
      bulkWidget:any,
      token: string = ""
    ) {
      try {
        const widgetNode = new WidgetTree();
        const output = GetWidgetForTree(bulkWidget, widgetId);
        //const output: any = await getWidgetCodeFromId(widgetId, token);
        visitedWidgets.push(widgetId);
  
        const widgetInfo = output?.data?.the_widget;
        widgetNode.name = widgetInfo?.the_widget_name?.data?.the_name;
        console.log("Widget name",widgetNode, widgetInfo);
        widgetNode.html = widgetInfo?.the_widget_html?.data?.the_html;
        widgetNode.css = widgetInfo?.the_widget_css?.data?.the_css;
        widgetNode.js = widgetInfo?.the_widget_js?.data?.the_js;
        widgetNode.root = Number(widgetInfo?.the_widget_root?.id ?? 0)
        // let isRoot = widgetNode.root != 0 ? true : false;
        // if(isRoot){
        // }
        widgetNode.origin = widgetNode.root;
        // else{
        //   widgetNode.origin = Number( 
        //     widgetInfo?.the_widget_origin?.data?.the_origin || widgetInfo?.the_widget_origin?.data?.the_originid
        //   );
        // }

        widgetNode.version =
          widgetInfo?.the_widget_version?.data?.the_version;
        widgetNode.clean = widgetInfo?.the_widget_clean?.data?.the_clean;
        widgetNode.timestamp =
          widgetInfo?.the_widget_timestamp?.data?.the_timestamp;
        widgetNode.id = output?.id;
        const widgetTypeValue = widgetInfo?.the_widget_type?.data?.the_type;
        if (widgetTypeValue == "null" || widgetTypeValue == null) {
          widgetNode.type = "the_element_name";
        } else {
          widgetNode.type = widgetTypeValue;
        }
        widgetNode.after_render =
          widgetInfo?.the_widget_after_render?.data?.the_after_render;
        widgetNode.before_render =
          widgetInfo?.the_widget_before_render?.data?.the_before_render;
        widgetNode.dependency = widgetInfo?.the_widget_dependency?.data?.the_dependency;
  
        widgetNode.update = widgetInfo?.the_widget_update?.data?.the_update;
        widgetNode.widgetId = widgetId;
        widgetNode.mount_child =
          widgetInfo?.the_widget_mount_child?.data?.the_mount_child;
        const childWidgets = widgetInfo?.the_widget_s_child;
        if (output?.useLatest) {
          widgetNode.useLatest = true;
        }
        if (output?.sChildId) {
          widgetNode.sChildId = output.sChildId
        }
        // libraries
        const widgetLibraryCSS = widgetInfo?.the_widget_s_css_library?.map((cssLibary: any) => {
          const cssLibraryOrder = cssLibary?.data?.the_css_library?.the_css_library_order?.data?.the_order
          const cssLibraryURL = cssLibary?.data?.the_css_library?.the_css_library_url?.data?.the_url
          return {
            order: cssLibraryOrder,
            url: cssLibraryURL
          }
        })
        const widgetLibraryJS = widgetInfo?.the_widget_s_js_library?.map((jsLibary: any) => {
          const jsLibraryOrder = jsLibary?.data?.the_js_library?.the_js_library_order?.data?.the_order
          const jsLibraryURL = jsLibary?.data?.the_js_library?.the_js_library_url?.data?.the_url
          return {
            order: jsLibraryOrder,
            url: jsLibraryURL
          }
        })
        widgetNode.library = {css: widgetLibraryCSS || [], js: widgetLibraryJS || []}

        // asssistant
        const assistantData = widgetInfo?.the_widget_assistant?.data?.the_assistant
        widgetNode.assistant = {
          id: assistantData?.the_assistant_id?.data?.the_id,
          input: assistantData?.the_assistant_input?.data?.the_input,
          type: assistantData?.the_assistant_type?.data?.the_type,
        }

        // custom function
        const customFunctionList = widgetInfo?.the_widget_s_custom_function?.map((customFunction: any) => {
          const customFunctionData = customFunction?.data?.the_custom_function
          return {
            id: customFunction?.id,
            name: customFunctionData?.the_custom_function_name?.data?.the_name,
            slug: customFunctionData?.the_custom_function_slug?.data?.the_slug,
            code: customFunctionData?.the_custom_function_code?.data?.the_code,
          }
        })
        widgetNode.custom_functions = customFunctionList

        // if there are children present in the widget then convert the children to widget and put it inside of the tree.
        if (childWidgets?.length) {
          for (let i = 0; i < childWidgets.length; i++) {
            const childWidgetId =
              childWidgets[i]?.data.the_child_widget?.the_child_widget_info
                ?.id ||
              childWidgets[i]?.data.the_child_widget?.the_child_widget_parent
                ?.data?.the_parent;
            const childWidget: WidgetTree = await getWidgetBulkFromId(
              childWidgetId,
              visitedWidgets,
              bulkWidget,
              token
            );
            const childWidgetTypeValue =
              childWidgets[i]?.data?.the_child_widget?.the_child_widget_type
                ?.data?.the_type;
            const childWidgetWrapperId =
              childWidgets[i]?.data?.the_child_widget
                ?.the_child_widget_wrapper?.data?.the_wrapper;
            if (childWidgetTypeValue == "null" || childWidgetTypeValue == null) {
              childWidget.type = "the_element_name";
            } else {
              childWidget.type = childWidgetTypeValue;
            }
            childWidget.wrapper = childWidgetWrapperId;
            widgetNode.children.push(childWidget);
          }
        }
        return widgetNode;
      } catch (ex) {
        if (ex instanceof Error) {
          console.error("error converting bulkwidget to widget tree", ex.message);
        }
        throw ex;
      }
    }

    /**
     * Converts a widget tree structure into live widget instances and mounts to DOM.
     *
     * Recursively instantiates widgets from tree data, sets up parent-child relationships,
     * applies styles, and mounts to the specified parent element.
     *
     * @param tree - The widget tree to convert
     * @param parentElement - DOM element to mount the widget to
     * @param isMain - Whether this is the main/root widget
     * @param props - Optional properties to pass to the widget
     * @param state - Optional state data to pass to the widget
     * @param parentWidget - Parent widget instance for context
     * @returns Promise resolving to the instantiated widget
     */
    export async function convertWidgetTreeToWidget(
      tree: WidgetTree,
      parentElement: HTMLElement,
      isMain: boolean = true,
      props?: any,
      state?:any,
      parentWidget:StatefulWidget|null = null
    ) {
      const newWidget: BuilderStatefulWidget = new BuilderStatefulWidget();
      newWidget.html = tree.html;
      if(parentWidget){
        newWidget.parentWidget = makeShallow(parentWidget);
      }
      newWidget.widgetType = tree.type;
      newWidget.componentDidMountFunction = tree.before_render;
      newWidget.addEventFunction = tree.after_render;
      newWidget.mountChildWidgetsFunction = tree.mount_child;
      newWidget.widgetState = {...state};
      newWidget.customFunctions = tree.custom_functions;
      newWidget.widgetDependenciesData = tree.dependency;
      newWidget.widgetId = tree.id;
      newWidget.widgetName = tree.name;
      // newWidget.css = `#${tree.id} { ${tree.css} }`;
      // newWidget.css = newWidget.css ? newWidget.css : "";
      if (props) newWidget.data = props;
      parentElement.innerHTML = "";
      const newParent = parentElement;
      //let newParent = appendWidgetContainerToParent(parentElement, tree.id, isMain);
      isMain = false;
      if (newParent) {
        await newWidget.mount(newParent);
        tree.widget = newWidget;
        if (tree.children.length > 0) {
          if (newWidget.childWidgetElement?.length > 0) {
            for (let i = 0; i < tree.children?.length; i++) {
              const child = tree.children[i];
              for (let j = 0; j < newWidget.childWidgetElement.length; j++) {
                const widgetElement = newWidget.childWidgetElement[j];
                if (
                  child.wrapper === widgetElement.id
                ) {
                  const clearedChildWidget = clearDraggedWidget(child);
                  child.html = `<div id="${child.wrapper}">${child.html}</div>`;
                  const childWidget = await convertWidgetTreeToWidget(
                    clearedChildWidget,
                    widgetElement,
                    isMain,
                    newWidget.data,
                    newWidget.widgetState,
                    newWidget
                  );
                  newWidget.childWidgets.push(childWidget);
                  // newWidget.css =
                  //   newWidget.css +
                  //   `div[data-widgetid="${child.id}"] { ${child.css} }`;
                  // newWidget.css = childWidget.css + `#${child.wrapper} { ${child.css} }`;
                  newWidget.css = newWidget.css + childWidget.css + `#${widgetElement.id} { ${child.css} }`;
                  childWidget.dataChange((value: Concept) => {
                    const type = value?.type?.characterValue;
                    if (type) {
                      newWidget.childrenData[type] = value;
                    }
                  });
                }
              }
            }
          }
        }
      }
  
      // Unwrap specific containers
     // await unwrapContainers(parentElement, ".mftsccs-marking-element");
      await unwrapContainers(parentElement, ".widget_container");
  
      return newWidget;
    }

/**
 * Creates a shallow copy of an object, excluding arrays and nested objects.
 *
 * @param input - Object to create shallow copy from
 * @returns Shallow copy with only primitive and null values
 */
export function makeShallow(input:any){
  const shallow:any = {};

  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== "object" || value === null || !Array.isArray(value)) {
      shallow[key] = value;
    }
  }
  return shallow;
}

/**
 * Converts widget tree to widget instances with development mode wrapper support.
 *
 * Similar to convertWidgetTreeToWidget but includes development mode features
 * like visual editing and type selection.
 *
 * @param tree - The widget tree to convert
 * @param parentElement - DOM element to mount the widget to
 * @param isMain - Whether this is the main/root widget
 * @param state - Optional state data to pass to the widget
 * @param isInDevelopment - Enable development mode features
 * @param parentWidget - Parent widget instance for context
 * @returns Promise resolving to the instantiated widget
 */
export async function convertWidgetTreeToWidgetWithWrapper(tree: WidgetTree, parentElement:HTMLElement, isMain:boolean = true, state?:object, isInDevelopment?: boolean, parentWidget:StatefulWidget|null = null){
  let newWidget: BuilderStatefulWidget = new BuilderStatefulWidget();
  newWidget.html = tree.html;
  if(parentWidget){
    newWidget.parentWidget = makeShallow(parentWidget);
  }
  newWidget.widgetState = {...state};
  newWidget.widgetType = tree.type;
  newWidget.componentDidMountFunction = tree.before_render;
  newWidget.addEventFunction = tree.after_render;
  newWidget.mountChildWidgetsFunction = tree.mount_child;
  newWidget.customFunctions = tree.custom_functions;
  newWidget.widgetDependenciesData = tree.dependency;
  newWidget.widgetId = tree.id;
  newWidget.widgetName = tree.name;
  newWidget.inDevelopment = isInDevelopment === false ? false : true;
  // newWidget.css = newWidget.css ? newWidget.css : "";
  parentElement.innerHTML = "";
  let newParent = parentElement;
  //let newParent = appendWidgetContainerToParent(parentElement, tree.id, isMain);
  isMain = false;
  if(newParent){
      await newWidget.mount(newParent);
      tree.widget = newWidget;
      if(tree.children.length > 0){
          if(newWidget.childWidgetElement?.length > 0){
              for(let i=0; i<tree.children?.length; i++){
                  let child = tree.children[i];
                  for(let j=0; j<newWidget.childWidgetElement.length; j++){
                      let widgetElement = newWidget.childWidgetElement[j];
                      // if ((child.id === Number(widgetElement.getAttribute("data-widgetid"))) && (child.wrapper === widgetElement.id)) {
                      if ((child.wrapper === widgetElement.id)) {
                          const clearedChildWidget = clearDraggedWidget(child);
                          const childWidget =  await convertWidgetTreeToWidgetWithWrapper(clearedChildWidget, widgetElement, isMain, newWidget.widgetState, isInDevelopment,newWidget);
                          newWidget.childWidgets.push(childWidget);
                          // newWidget.css = childWidget.css + `#${child.wrapper} { ${child.css} }`;
                          newWidget.css = newWidget.css + childWidget.css + `#${widgetElement.id} { ${child.css} }`;
                          childWidget.dataChange((value: Concept) => {
                              console.log("This is the data change in child", value);
                              let type = value?.type?.characterValue;
                              if (type) {
                                  newWidget.childrenData[type] = value;
                              }
                              console.log("new child data", newWidget.childrenData);
                          });
                      }                        
                  }
              }
          }
      }
  }
  console.log("newWidget ->", newWidget,tree);
  return newWidget;
}

/**
 * Fetches widget code and metadata from backend by widget ID.
 *
 * @param widgetId - The widget ID to fetch
 * @param token - Authentication token
 * @returns Promise resolving to widget code data
 */
    async function getWidgetCodeFromId(widgetId: number, token: string) {
      try {
        const searchFirst = new SearchQuery();
        searchFirst.composition = widgetId;
        searchFirst.fullLinkers = [
          "the_widget",
          "the_widget_widget",
          "the_widget_name",
          "the_widget_html",
          "the_widget_css",
          "the_widget_js",
          "the_widget_timestamp",
          "the_widget_type",
          "the_widget_after_render",
          "the_widget_before_render",
          "the_widget_update",
          "the_widget_mount_child",
          "the_widget_clean",
          "the_widget_s_child",
          "the_widget_version",
          "the_widget_origin",
        ];
        searchFirst.inpage = 100;
  
        const searchSecond = new SearchQuery();
        searchSecond.fullLinkers = [
          "the_child_widget",
          "the_child_widget_type",
          "the_child_widget_parent",
          "the_child_widget_wrapper",
          "the_child_widget_info",
        ];
        searchSecond.inpage = 100;
  
        const queryParams = [searchFirst, searchSecond];
        const output = await SearchLinkMultipleAll(queryParams, token);
        console.log("getWidgetCodeFromId output ->", output);
        return output;
      } catch (error: any) {
        console.error("error", error);
        throw error;
      }
    }

/**
 * Cleans widget HTML by removing builder-specific classes and attributes.
 *
 * Removes drag-and-drop handlers, widget container classes, and other
 * builder-only markup before rendering for production.
 *
 * @param widgetTree - The widget tree to clean
 * @returns The cleaned widget tree
 */
    function clearDraggedWidget(widgetTree: WidgetTree): WidgetTree {
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*\bclass=["'][^"']*\bwidget_container\b[^"']*["'][^>]*>/g,
        (match) => {
          return match.replace(/\bwidget_container\b/g, "").trim();
        }
      );
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*\bdraggable=["'][^"']*\btrue\b[^"']*["'][^>]*>/g,
        (match) => {
          return match.replace(/\btrue\b/g, "false").trim();
        }
      );
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*\bclass=["'][^"']*\bhover-element\b[^"']*["'][^>]*>/g,
        (match) => {
          return match.replace(/\bhover-element\b/g, "").trim();
        }
      );
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*\bclass=["'][^"']*\bwb-block\b[^"']*["'][^>]*>/g,
        (match) => {
          return match.replace(/\bwb-block\b/g, "").trim();
        }
      );
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*onclick="widgetSelected\(event\)"\s*,?\s*ondragover="_dragService\.dragOverWidgetElement\(event\)"\s*,?\s*ondrop="_dragService\.dropWidgetElement\(event\)"\s*,?\s*ondragstart="_dragService\.dragStartWidgetElement\(event\)"\s*,?\s*ondragend="_dragService\.dragEndWidgetElement\(event\)"[^>]*>/g,
        (match) => {
          return match
            .replace(/onclick="widgetSelected\(event\)"/g, 'onclick=""')
            .replace(
              /ondragover="_dragService\.dragOverWidgetElement\(event\)"/g,
              'ondragover=""'
            )
            .replace(
              /ondrop="_dragService\.dropWidgetElement\(event\)"/g,
              'ondrop=""'
            )
            .replace(
              /ondragstart="_dragService\.dragStartWidgetElement\(event\)"/g,
              'ondragstart=""'
            )
            .replace(
              /ondragend="_dragService\.dragEndWidgetElement\(event\)"/g,
              'ondragend=""'
            )
            .trim();
        }
      );
      widgetTree.html = widgetTree.html.replace(
        /<[^>]*\bondragstart=["'][^"']*\b_dragService\.onWidgetDragStart\(event\)\b[^"']*["'][^>]*>/g,
        (match) => {
          return match
            .replace(/\b_dragService\.onWidgetDragStart\(event\)\b/g, "")
            .trim();
        }
      );
      return widgetTree;
    }

/**
 * Unwraps container elements, promoting child nodes to parent level.
 *
 * @param widgetContainerEl - The container element to unwrap
 * @param queryParam - CSS selector for containers to unwrap
 * @returns The modified element
 */
    async function unwrapWidgetContainers(widgetContainerEl: any, queryParam: string) {
      // Select all div elements with the queryParam
      if (widgetContainerEl && widgetContainerEl.nodeType === 1) {
        const widgetContainers = widgetContainerEl.querySelectorAll(queryParam);
    
        // Loop through each div and replace it with its inner content
        widgetContainers.forEach((element: any) => {
          // Move all child nodes of the div before the div
          while (element.firstChild) {
            element.parentNode.insertBefore(element.firstChild, element);
          }
          // Remove the empty div
          element.remove();
        });
    
      }
      return widgetContainerEl;
    }

/**
 * Recursively unwraps all matching container elements within a parent.
 *
 * @param parentElement - Parent element to search within
 * @param selector - CSS selector for containers to unwrap
 */
    export async function unwrapContainers(parentElement: HTMLElement, selector: string) {
      const elements: any = parentElement.querySelectorAll(selector);
      for (const el of elements) {
        const parent = el.parentElement;
        if (parent) {
          while (el.firstChild) {
            const unwrappedChild = await unwrapWidgetContainers(
              el.firstChild,
              selector
            );
            parent.insertBefore(unwrappedChild, el);
          }
          parent.removeChild(el);
        }
      }
    }

/**
 * Opens the documentation preview modal for a widget.
 *
 * Fetches and displays widget documentation including API specs, code examples,
 * images, videos, and links.
 *
 * @param widgetId - The widget ID to show documentation for
 */
export async function openDocumentationPreviewModal(widgetId: number) {
  const documentationQueryText = new FreeschemaQuery();
  documentationQueryText.typeConnection = "the_widget_documentation";
  documentationQueryText.name = "documentationText";
  documentationQueryText.selectors = ["the_documentation_text"];

  const documentationQuery = new FreeschemaQuery();
  documentationQuery.typeConnection = "the_widget_s_documentation";
  documentationQuery.name = "documentationBlank";
  documentationQuery.selectors = [
    "the_documentation_text",
    "the_documentation_content",
    "the_documentation_language",
    "the_documentation_doc_title",
    "the_documentation_folder",
    "the_documentation_creator_email",
    "the_documentation_created_by",
    "the_documentation_content",
    "the_documentation_type",

    "the_documentation_s_doc_url",
    "the_documentation_s_image_url",
    "the_documentation_s_video_link",

    "the_documentation_auth_type",
    "the_documentation_bearer_token",
    "the_documentation_method",
    "the_documentation_method_url",
    "the_documentation_username",
    "the_documentation_password",
    "the_documentation_s_json_list",
    "the_documentation_api_script",
    "the_documentation_api_body",

    "the_documentation_code_editor",
    "the_documentation_return",
  ];

  const documentationJSONList = new FreeschemaQuery();
  documentationJSONList.typeConnection = "the_documentation_s_json_list";
  documentationJSONList.name = "documentationJSON";
  documentationJSONList.selectors = [
    "the_json_list_key",
    "the_json_list_value",
  ];

  documentationQuery.freeschemaQueries = [documentationJSONList];

  const allWidgetCodes = new FreeschemaQuery();
  allWidgetCodes.conceptIds = [widgetId];
  allWidgetCodes.freeschemaQueries = [
    documentationQueryText,
    documentationQuery,
  ];
  allWidgetCodes.inpage = 100;
  allWidgetCodes.outputFormat = DATAID;

  await SchemaQueryListener(allWidgetCodes, "").subscribe(async (data: any) => {
    let widgetDocumentData: any;
    const textDocumentationData =
      data?.[0]?.data?.the_widget?.the_widget_documentation?.data
        ?.the_documentation?.the_documentation_text?.data?.the_text || "";
    if (textDocumentationData) {
      widgetDocumentData = textDocumentationData;
    }

    const widgetDoucumentationContentData =
      data?.[0]?.data?.the_widget?.the_widget_s_documentation;

    if (widgetDoucumentationContentData?.length) {
      const documentationDataList = widgetDoucumentationContentData?.map(
        (docItem: any) => {
          const docData = docItem?.data?.the_documentation;
          const docType = docData?.the_documentation_type?.data?.the_type;
          const docContent =
            docData?.the_documentation_content?.data?.the_content;
          const docCreatorEmail =
            docData?.the_documentation_creator_email?.data?.the_creator_email;
          const docTitle =
            docData?.the_documentation_doc_title?.data?.the_doc_title;

          // api type
          const docMethod = docData?.the_documentation_method?.data?.the_method;
          const docMethodURL =
            docData?.the_documentation_method_url?.data?.the_method_url;
          const docBearerToken =
            docData?.the_documentation_bearer_token?.data?.the_bearer_token;
          const docUsername =
            docData?.the_documentation_username?.data?.the_username;
          const docPassword =
            docData?.the_documentation_password?.data?.the_password;
          const docAuthType =
            docData?.the_documentation_auth_type?.data?.the_auth_type;
          const docJsonList = docData?.the_documentation_s_json_list;
          const docAPIScript = docData?.the_documentation_api_script?.data?.the_api_script;
          const docAPIBody = docData?.the_documentation_api_body?.data?.the_api_body;

          // function type
          const docLanguage =
            docData?.the_documentation_language?.data?.the_language;
          const docReturn = docData?.the_documentation_return?.data?.the_return;
          const docCodeEditor =
            docData?.the_documentation_code_editor?.data?.the_code_editor;

          // image and links type
          const docLinkURL = docData?.the_documentation_s_doc_url;
          const docImageURL = docData?.the_documentation_s_image_url;
          const docVideoURL = docData?.the_documentation_s_video_link;

          let finalDocumentationData: any = {
            type: docType,
            content: docContent,
            creatorEmail: docCreatorEmail,
            title: docTitle,
          };

          if (docType === "blank") {
            finalDocumentationData = {
              ...finalDocumentationData,
            };
          } else if (docType === "api") {
            const jsonList: any = [];
            if (docJsonList?.length) {
              docJsonList?.forEach((jsonItem: any) => {
                jsonList.push({
                  key: jsonItem?.data?.the_json_list?.the_json_list_key?.data
                    ?.the_key,
                  value:
                    jsonItem?.data?.the_json_list?.the_json_list_value?.data
                      ?.the_value,
                });
              });
            }
            finalDocumentationData = {
              ...finalDocumentationData,
              method: docMethod,
              methodURL: docMethodURL,
              authType: docAuthType,
              username: docUsername,
              password: docPassword,
              bearerToken: docBearerToken,
              json: jsonList,
              script: docAPIScript,
              body: docAPIBody
            };
          } else if (docType === "function") {
            finalDocumentationData = {
              ...finalDocumentationData,
              language: docLanguage,
              return: docReturn,
              codeEditor: docCodeEditor,
            };
          }
          // } else if (docType === "imgAndLink") {
            const imageURLs: string[] = [];
            const videoURLs: string[] = [];
            const linkURLs: string[] = [];
            if (docImageURL?.length) {
              docImageURL?.forEach((imgItem: any) => {
                imageURLs.push(imgItem?.data?.the_image_url);
              });
            }
            if (docVideoURL?.length) {
              docVideoURL?.forEach((videoItem: any) => {
                videoURLs.push(videoItem?.data?.the_video_link);
              });
            }
            if (docLinkURL?.length) {
              docLinkURL?.forEach((linkItem: any) => {
                linkURLs.push(linkItem.data?.the_doc_url);
              });
            }
            finalDocumentationData = {
              ...finalDocumentationData,
              imageList: imageURLs,
              linkList: linkURLs,
              videoList: videoURLs
            };
          // }
          return finalDocumentationData;
        }
      );
      widgetDocumentData = documentationDataList;
    }

    await openModal("widget-documentation-preview-modal");
    showWidgetDocumentation(widgetDocumentData, widgetId);
  });

}

/**
 * Renders widget documentation content into the documentation view.
 *
 * Formats and displays documentation data including text, API details,
 * code examples, and media attachments.
 *
 * @param widgetDocumentData - Documentation data to display
 * @param widgetId - The widget ID being documented
 */
export async function showWidgetDocumentation(widgetDocumentData: any, widgetId: number) {
  const viewEl = <HTMLElement>document.getElementById('documentation-view');
  if (BaseUrl.DOCUMENTATION_WIDGET != 0 ) {
    await renderLatestWidget(BaseUrl.DOCUMENTATION_WIDGET, viewEl, {currentWidgetId: widgetId});
    return
  }

  const previewContainer = <HTMLDivElement>(
    document.getElementById("documentation-preview")
  );

  previewContainer.innerHTML = ''

  if (widgetDocumentData && widgetDocumentData?.length && typeof widgetDocumentData !== "string") {
    widgetDocumentData?.forEach((widgetDoc: any) => {
      const contentTitleEl = <HTMLHeadingElement>document.createElement("h3");
      let widgetDocType = "";
      switch (widgetDoc?.type) {
        case "api":
          widgetDocType = "API";
          break;
        case "function":
          widgetDocType = "Functions and Classes";
          break;
        case "imgAndLink":
          widgetDocType = "Images and Links";
          break;
        default:
          widgetDocType = "";
      }

      contentTitleEl.innerHTML = `
        ${widgetDoc?.title} ${widgetDocType ? "(" + widgetDocType + ")" : ""}
      `;
      previewContainer?.appendChild(contentTitleEl);

      const contentEl = <HTMLDivElement>document.createElement("div");
      contentEl.classList.add("widget-doc-content");
      if (widgetDoc?.content) {
        contentEl.innerHTML = widgetDoc.content
        previewContainer?.appendChild(contentEl);
      }

      const extraDocElement = document.createElement("div");
      extraDocElement.classList.add("widget-doc-section");
      // if (widgetDoc.type === "blank") {
      //   extraDocElement.innerHTML = `
      //     <p class="documentation-creator">- added by: <span>${widgetDoc?.creatorEmail}</span></p>
      //   `;
      // } else 
      if (widgetDoc.type === "api") {
        let authTypeData = "";
        if (widgetDoc.authType === "basicAuth") {
          authTypeData = `
            <p>username: <code>${widgetDoc?.username}</code></p>
            <p>password: <code>${widgetDoc?.password}</code></p>
          `;
        } else if (widgetDoc.authType === "bearerToken") {
          authTypeData = `
          <h6>Token: <code>${widgetDoc?.bearerToken}</code></h6>
          `;
        } else {
          authTypeData = "None";
        }
        const docJSONList = widgetDoc.json
          .map((jsonItem: any) => {
            return `${jsonItem?.key}: ${jsonItem?.value}`;
          })
          .join(", ");

        const docJSONListPreEl = document.createElement("pre");
        docJSONListPreEl.textContent = docJSONList;

        extraDocElement.innerHTML = `
          <div class="pv-3">
            <h6>Method Type: <code>${widgetDoc?.method.toUpperCase()}</code></h6>
            <h6>Endpoint: <code>${widgetDoc?.methodURL}</code></h6>
          </div>
          <div class="pv-3">
            <h6>Auth Type: <code>${widgetDoc?.authType?.toUpperCase() || ""}</code></h6>
            ${authTypeData}
          </div>
          <div class="pv-3">
            <h6>JSON</h6>
            <code class="pre-wrapper" id="json-list-pre"></code>
          </div>
          <div class="pv-3">
            <h6>Body</h6>
            ${widgetDoc.body}
          </div>
          <div class="pv-3">
            <h6>Scripts</h6>
            ${widgetDoc.script}
          </div>
        `;
        const jsonlistCodeWrapper = <HTMLElement>extraDocElement.querySelector('#json-list-pre');
        if (jsonlistCodeWrapper) {
          jsonlistCodeWrapper.appendChild(docJSONListPreEl);
          jsonlistCodeWrapper.removeAttribute("id");
        }
      } else if (widgetDoc.type === "function") {
        const codeEditorPreEl = document.createElement("pre");
        codeEditorPreEl.textContent = widgetDoc?.codeEditor;

        const returnPreEl = document.createElement("pre");
        returnPreEl.textContent = widgetDoc?.return;
        
        extraDocElement.innerHTML = `
          <div class="mv-3">
            <h6>Parameter</h6>
            <p>Language: ${widgetDoc?.language}</p>
            <code class="pre-wrapper" id="editor-pre"></pre></code>
            <h6>Returns</h6>
            <code class="pre-wrapper" id="return-pre"></code>
          </div>
        `;

        const codeWrapperFirst = <HTMLElement>extraDocElement.querySelector('#editor-pre');
        if (codeWrapperFirst) {
          codeWrapperFirst.appendChild(codeEditorPreEl);
          codeWrapperFirst.removeAttribute("id");
        }
        const codeWrapperSecond = <HTMLElement>extraDocElement.querySelector('#return-pre');
        if (codeWrapperSecond) {
          codeWrapperSecond.appendChild(returnPreEl);
          codeWrapperSecond.removeAttribute("id");
        }
      }
      // } else if (widgetDoc.type === "imgAndLink") {
      const imgAndLinkEl = document.createElement("div");
      imgAndLinkEl.classList.add("mv-3");
      const webURLs = widgetDoc?.linkList
        ?.map((linkItem: string) => {
          return `
            <p>${linkItem}</p>
          `;
        })
        .join("");
      const imageURLs = widgetDoc?.imageList
        ?.map((imgItem: string) => {
          return `
          <img src="${imgItem}">
        `;
        })
        .join("");
      const videoURLs = widgetDoc?.videoList
        ?.map((videoItem: string) => {
          return `
            <iframe width="560" height="315" src="${videoItem}" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
        `;
        })
        .join("");

      const webURLsEl = webURLs?.length
        ? `
          <div class="mv-3">
          <h6>Web links</h6>
          ${webURLs}
          </div>
        `
        : "";
      const imageURLsEl = imageURLs?.length
        ? `
          <h6>Attachments</h6>
          <div class="documentation-attachments">
            ${imageURLs}
          </div>
        `
        : "";
      const videoURLsEl = videoURLs?.length
        ? `
            <h6>Videos</h6>
            <div class="documentation-attachments">
              ${videoURLs}
            </div>
            `
        : "";
      
        imgAndLinkEl.innerHTML = `
        <div class="mv-3">
          ${webURLsEl}
          ${imageURLsEl}
          ${videoURLsEl}
        </div>
        <p class="documentation-creator">- added by: <span>${widgetDoc?.creatorEmail}</span></p>
      `;
      // }
      extraDocElement?.appendChild(imgAndLinkEl);
      previewContainer?.appendChild(extraDocElement);
    });

  } else {
    if (widgetDocumentData !== undefined) {
      previewContainer.innerHTML = widgetDocumentData
    }
  }

}

/**
 * Opens a modal dialog by ID.
 *
 * @param modalId - The ID of the modal element to open
 */
export async function openModal(modalId: string) {
  const modal: any = document.getElementById(modalId);
  modal.showModal();
}

/**
 * Closes a modal dialog by ID and resets its form if present.
 *
 * @param modalId - The ID of the modal element to close
 */
export async function closeModal(modalId: string) {
  const modal: any = document.getElementById(modalId);
  const modalForm = modal?.querySelector("form");
  modalForm?.reset();
  modal?.close();
}
