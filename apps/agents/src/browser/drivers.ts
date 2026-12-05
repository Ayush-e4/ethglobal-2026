import type { DriverName } from "./config";
import type { Driver } from "./driver";
import { computerDriver } from "./driver-computer";
import { domDriver } from "./driver-dom";
import type { BrowseModel } from "./model";

/** BROWSER_DRIVER picks it; `dom` is the default (cheap and steady). Fresh per job: it keeps state. */
export const makeDriver = (name: DriverName, model: BrowseModel): Driver =>
  name === "computer" ? computerDriver(model) : domDriver(model);
