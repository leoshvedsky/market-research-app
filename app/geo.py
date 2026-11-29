"""Static geography reference: state FIPS codes and postal abbreviations."""
from __future__ import annotations

# (fips, postal, name) for the 50 states, DC and Puerto Rico.
STATES: list[tuple[str, str, str]] = [
    ("01", "AL", "Alabama"), ("02", "AK", "Alaska"), ("04", "AZ", "Arizona"),
    ("05", "AR", "Arkansas"), ("06", "CA", "California"), ("08", "CO", "Colorado"),
    ("09", "CT", "Connecticut"), ("10", "DE", "Delaware"), ("11", "DC", "District of Columbia"),
    ("12", "FL", "Florida"), ("13", "GA", "Georgia"), ("15", "HI", "Hawaii"),
    ("16", "ID", "Idaho"), ("17", "IL", "Illinois"), ("18", "IN", "Indiana"),
    ("19", "IA", "Iowa"), ("20", "KS", "Kansas"), ("21", "KY", "Kentucky"),
    ("22", "LA", "Louisiana"), ("23", "ME", "Maine"), ("24", "MD", "Maryland"),
    ("25", "MA", "Massachusetts"), ("26", "MI", "Michigan"), ("27", "MN", "Minnesota"),
    ("28", "MS", "Mississippi"), ("29", "MO", "Missouri"), ("30", "MT", "Montana"),
    ("31", "NE", "Nebraska"), ("32", "NV", "Nevada"), ("33", "NH", "New Hampshire"),
    ("34", "NJ", "New Jersey"), ("35", "NM", "New Mexico"), ("36", "NY", "New York"),
    ("37", "NC", "North Carolina"), ("38", "ND", "North Dakota"), ("39", "OH", "Ohio"),
    ("40", "OK", "Oklahoma"), ("41", "OR", "Oregon"), ("42", "PA", "Pennsylvania"),
    ("44", "RI", "Rhode Island"), ("45", "SC", "South Carolina"), ("46", "SD", "South Dakota"),
    ("47", "TN", "Tennessee"), ("48", "TX", "Texas"), ("49", "UT", "Utah"),
    ("50", "VT", "Vermont"), ("51", "VA", "Virginia"), ("53", "WA", "Washington"),
    ("54", "WV", "West Virginia"), ("55", "WI", "Wisconsin"), ("56", "WY", "Wyoming"),
    ("72", "PR", "Puerto Rico"),
]

FIPS_TO_POSTAL = {f: p for f, p, _ in STATES}
FIPS_TO_NAME = {f: n for f, _, n in STATES}


class Area:
    """A place the user is researching: the US, a state, a county or a ZIP (ZCTA)."""

    def __init__(self, level: str, state: str | None = None, county: str | None = None,
                 zip_code: str | None = None):
        if level not in {"us", "state", "county", "zip"}:
            raise ValueError(f"unknown level {level!r}")
        if level in {"state", "county"} and (not state or state not in FIPS_TO_POSTAL):
            raise ValueError("a valid 2-digit state FIPS code is required")
        if level == "county" and not (county and len(county) == 3 and county.isdigit()):
            raise ValueError("a 3-digit county FIPS code is required")
        if level == "zip" and not (zip_code and len(zip_code) == 5 and zip_code.isdigit()):
            raise ValueError("a 5-digit ZIP code is required")
        self.level, self.state, self.county, self.zip = level, state, county, zip_code

    @property
    def fips(self) -> str | None:
        if self.level == "state":
            return self.state
        if self.level == "county":
            return f"{self.state}{self.county}"
        return None

    def census_params(self, zip_geo: str = "zip code tabulation area") -> dict[str, str]:
        """`for`/`in` parameters for the Census Data API."""
        if self.level == "us":
            return {"for": "us:1"}
        if self.level == "state":
            return {"for": f"state:{self.state}"}
        if self.level == "county":
            return {"for": f"county:{self.county}", "in": f"state:{self.state}"}
        return {"for": f"{zip_geo}:{self.zip}"}

    def parents(self) -> list[Area]:
        """Benchmarks to compare against: the state (if any), then the nation."""
        out: list[Area] = []
        if self.level == "county":
            out.append(Area("state", self.state))
        if self.level != "us":
            out.append(Area("us"))
        return out
