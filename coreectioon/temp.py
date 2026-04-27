import pandas as pd
import os

def apply_correction(df, **kwargs):
    """
    REQUIRED ENTRY POINT: This is what the IMDAA Engine calls.
    
    Parameters:
    - df: The input pandas DataFrame (containing lat, lon, time, and data columns)
    - kwargs: Includes 'frequency' (daily, hourly, 6hourly) and other metadata
    
    Returns:
    - dict: { "filename_suffix": pd.DataFrame }
    """
    
    # 1. Get the frequency from the UI selection
    freq_code = "D" if kwargs.get("frequency") == "daily" else "H"
    
    # 2. Identify the variable column (everything except metadata)
    meta_cols = ["lat", "lon", "time", "station"]
    var_cols = [c for c in df.columns if c not in meta_cols]
    
    # Let's assume we process the first data variable found
    if not var_cols:
        return {}
    
    target_var = var_cols[0]
    
    # 3. Pivot for time-series aggregation
    # We round lat/lon to create unique location IDs
    df['loc_id'] = df['lat'].round(4).astype(str) + "_" + df['lon'].round(4).astype(str)
    ts_pivot = df.pivot_table(index='time', columns='loc_id', values=target_var)
    ts_pivot.index = pd.to_datetime(ts_pivot.index)

    # 4. Perform Aggregations
    # Note: Returning them as a dictionary allows the app to 
    # generate multiple files with proper names automatically.
    results = {
        "TMAX": ts_pivot.resample(freq_code).max(),
        "TMIN": ts_pivot.resample(freq_code).min(),
        "TAVG": ts_pivot.resample(freq_code).mean()
    }

    return results