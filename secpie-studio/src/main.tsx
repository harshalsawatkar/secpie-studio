import { render } from "preact";
import "./styles/theme.css";
import "./styles/components.css";
import "./styles/ide.css";
import { App } from "./App";

const root = document.getElementById("app");
if (root) {
  render(<App />, root);
}
