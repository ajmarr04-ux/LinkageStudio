# Reference Fixtures

This directory holds reference linkage definitions and expected joint/coupler curves (including CAD/MBD cross-check exports from SolidWorks or Onshape at 10° steps) used by the `@linkage-studio/core` validation suite.

## Schema

Each JSON fixture file follows:

```json
{
  "name": "crank-rocker-ref",
  "source": "analytical | solidworks | onshape",
  "mechanism": {
    "type": "fourbar",
    "params": {
      "O2": [0, 0],
      "O4": [80, 0],
      "a": 25,
      "b": 70,
      "c": 60,
      "P": [35, 22],
      "branch": 1,
      "theta0": 0
    }
  },
  "toleranceMm": 0.0001,
  "samples": [
    { "thetaDeg": 0, "A": [25, 0], "B": [71.4545, 59.3886], "P": [59.1046, 20.6929] }
  ]
}
```
