import { installSmoothWheel } from "./smoothScroll";
import { lockPageScroll } from "./lockScroll";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Theme } from "@astryxdesign/core/theme";
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { themes, defaultThemeSlug } from "./astryx-themes";
import "./app.css";
import { App } from "./App";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDayjs } from "@mui/x-date-pickers/AdapterDayjs";

// MUI (charts + date pickers) follows the system light/dark mode, like the Astryx theme, and inherits the app font.
function MuiShell({ children }: { children: React.ReactNode }) {
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const theme = createTheme({
    palette: { mode: dark ? "dark" : "light", primary: { main: "#BF2C37" }, background: { paper: dark ? "#26282c" : "#ffffff" } },
    typography: { fontFamily: "inherit" },
  });
  return <ThemeProvider theme={theme}><LocalizationProvider dateAdapter={AdapterDayjs}>{children}</LocalizationProvider></ThemeProvider>;
}

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1 } } });

installSmoothWheel();
lockPageScroll();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Theme theme={themes[defaultThemeSlug]}>
      <QueryClientProvider client={queryClient}>
        <MuiShell>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </MuiShell>
      </QueryClientProvider>
    </Theme>
  </StrictMode>,
);
