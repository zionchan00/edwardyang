#!/bin/bash
cd "$(dirname "$0")" || exit 1
python3 launcher.py || {
  echo "Check the message above. The launcher requires Python 3.10 or newer."
  read -r -p "Press Return to close."
  exit 1
}
