import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  LocateFixed,
  MapPin,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { BLOOD_GROUPS } from '../lib/bloodRules';
import { formatInventoryStatusLabel, sanitizeTelHref } from '../lib/bloodBankRules';
import {
  formatDateTimeShort,
  getInventoryStateBadgeClasses,
  type PublicBloodBank,
} from '../lib/bloodBankTypes';

interface BloodBankSearchPageProps {
  queryString: string;
  onNavigate: (to: string) => void;
}

const RADIUS_OPTIONS = [5, 10, 25, 50, 100, 250];

export function BloodBankSearchPage({ queryString, onNavigate }: BloodBankSearchPageProps) {
  const initialParams = new URLSearchParams(queryString);

  const [bloodGroup, setBloodGroup] = useState(initialParams.get('blood_group') ?? '');
  const [city, setCity] = useState(initialParams.get('city') ?? '');
  const [pincode, setPincode] = useState(initialParams.get('pincode') ?? '');
  const [latitude, setLatitude] = useState(initialParams.get('lat') ?? '');
  const [longitude, setLongitude] = useState(initialParams.get('lng') ?? '');
  const [radiusKm, setRadiusKm] = useState(initialParams.get('radius_km') ?? '25');
  const [availableOnly, setAvailableOnly] = useState(
    initialParams.get('available_only') === 'true' || Boolean(initialParams.get('blood_group'))
  );
  const [showCoords, setShowCoords] = useState(
    Boolean(initialParams.get('lat') || initialParams.get('lng'))
  );
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const [results, setResults] = useState<PublicBloodBank[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchResults = useCallback(
    async (opts: {
      bloodGroup: string;
      city: string;
      pincode: string;
      latitude: string;
      longitude: string;
      radiusKm: string;
      availableOnly: boolean;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (opts.bloodGroup) params.set('blood_group', opts.bloodGroup);
        if (opts.city.trim()) params.set('city', opts.city.trim());
        if (opts.pincode.trim()) params.set('pincode', opts.pincode.trim());
        if (opts.latitude.trim() && opts.longitude.trim()) {
          params.set('lat', opts.latitude.trim());
          params.set('lng', opts.longitude.trim());
          if (opts.radiusKm) params.set('radius_km', opts.radiusKm);
        }
        params.set('available_only', opts.availableOnly ? 'true' : 'false');

        const res = await fetch(`/api/blood-banks?${params.toString()}`);
        if (!res.ok) throw new Error('Unable to search blood banks.');
        const data = (await res.json()) as { results: PublicBloodBank[] };
        setResults(data.results ?? []);
      } catch {
        setError('Unable to load verified blood banks right now. Please try again.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void fetchResults({
      bloodGroup,
      city,
      pincode,
      latitude,
      longitude,
      radiusKm,
      availableOnly,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchResults({
      bloodGroup,
      city,
      pincode,
      latitude,
      longitude,
      radiusKm,
      availableOnly,
    });
  };

  const handleReset = () => {
    setBloodGroup('');
    setCity('');
    setPincode('');
    setLatitude('');
    setLongitude('');
    setRadiusKm('25');
    setAvailableOnly(false);
    setLocationError(null);
    void fetchResults({
      bloodGroup: '',
      city: '',
      pincode: '',
      latitude: '',
      longitude: '',
      radiusKm: '25',
      availableOnly: false,
    });
  };

  const handleUseMyLocation = () => {
    setLocationError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setShowCoords(true);
      setLocationError('Geolocation is unavailable in this browser. Enter coordinates below.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = pos.coords.latitude.toFixed(6);
        const nextLng = pos.coords.longitude.toFixed(6);
        setLatitude(nextLat);
        setLongitude(nextLng);
        setShowCoords(true);
        setLocating(false);
        void fetchResults({
          bloodGroup,
          city,
          pincode,
          latitude: nextLat,
          longitude: nextLng,
          radiusKm,
          availableOnly,
        });
      },
      () => {
        setShowCoords(true);
        setLocationError('Location access was denied. You can enter latitude and longitude manually.');
        setLocating(false);
      },
      { timeout: 8000 }
    );
  };

  const hasActiveFilters = Boolean(
    bloodGroup || city.trim() || pincode.trim() || (latitude.trim() && longitude.trim()) || availableOnly
  );

  return (
    <div className="bg-white">
      <section className="bg-[#FFF1F2]/70 border-b border-rose-100 py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#9F1239] mb-2">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Verified Facilities Only</span>
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold text-gray-900 tracking-tight">
                Find Verified Blood Banks
              </h1>
              <p className="mt-2 text-sm sm:text-base text-gray-600 leading-relaxed">
                Search administrator-verified blood banks by exact blood group, city, PIN code, or
                nearby coordinates. Inventory counts reflect each facility&apos;s latest submitted update.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 shrink-0">
              <a
                href="/blood-bank/register"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/blood-bank/register');
                }}
                className="px-5 py-2.5 text-sm font-semibold text-[#9F1239] bg-white border border-[#9F1239] rounded-full hover:bg-[#9F1239] hover:text-white transition-colors whitespace-nowrap"
              >
                Register Blood Bank
              </a>
              <a
                href="/blood-bank/login"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/blood-bank/login');
                }}
                className="px-5 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-full hover:border-[#9F1239] hover:text-[#9F1239] transition-colors whitespace-nowrap"
              >
                Blood Bank Login
              </a>
            </div>
          </div>

          <form
            noValidate
            onSubmit={handleSubmit}
            className="mt-6 bg-white border border-rose-200 rounded-2xl p-5 shadow-xs space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end">
              <div className="lg:col-span-3">
                <label htmlFor="bb-search-group" className="block text-xs font-semibold text-gray-700 mb-1">
                  Exact Blood Group
                </label>
                <select
                  id="bb-search-group"
                  value={bloodGroup}
                  onChange={(e) => {
                    const next = e.target.value;
                    setBloodGroup(next);
                    if (next) setAvailableOnly(true);
                  }}
                  className="w-full px-3 py-2.5 bg-white border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                >
                  <option value="">All Blood Groups</option>
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>

              <div className="lg:col-span-3">
                <label htmlFor="bb-search-city" className="block text-xs font-semibold text-gray-700 mb-1">
                  City
                </label>
                <input
                  id="bb-search-city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g., Bengaluru"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div className="lg:col-span-2">
                <label htmlFor="bb-search-pin" className="block text-xs font-semibold text-gray-700 mb-1">
                  PIN Code
                </label>
                <input
                  id="bb-search-pin"
                  type="text"
                  value={pincode}
                  onChange={(e) => setPincode(e.target.value)}
                  placeholder="e.g., 560001"
                  className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
                />
              </div>

              <div className="lg:col-span-4 flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Search className="w-4 h-4" />
                  <span>Search Banks</span>
                </button>
                <button
                  type="button"
                  onClick={handleUseMyLocation}
                  disabled={locating}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[#9F1239] border border-rose-300 rounded-full hover:bg-[#FFF1F2] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LocateFixed className="w-4 h-4" />
                  <span>{locating ? 'Locating...' : 'Near Me'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={availableOnly}
                    onChange={(e) => setAvailableOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-[#9F1239] focus:ring-rose-200"
                  />
                  <span>Available stock only</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowCoords((v) => !v)}
                  className="text-xs font-semibold text-[#9F1239] hover:underline cursor-pointer"
                >
                  {showCoords ? 'Hide coordinate filter' : 'Filter by coordinates & radius'}
                </button>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs font-medium text-gray-600 hover:text-[#9F1239] hover:underline cursor-pointer"
                >
                  Reset filters
                </button>
              )}
            </div>

            {showCoords && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div>
                  <label htmlFor="bb-search-lat" className="block text-xs font-semibold text-gray-600 mb-1">
                    Latitude
                  </label>
                  <input
                    id="bb-search-lat"
                    type="number"
                    step="any"
                    value={latitude}
                    onChange={(e) => setLatitude(e.target.value)}
                    placeholder="12.9716"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239]"
                  />
                </div>
                <div>
                  <label htmlFor="bb-search-lng" className="block text-xs font-semibold text-gray-600 mb-1">
                    Longitude
                  </label>
                  <input
                    id="bb-search-lng"
                    type="number"
                    step="any"
                    value={longitude}
                    onChange={(e) => setLongitude(e.target.value)}
                    placeholder="77.5946"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239]"
                  />
                </div>
                <div>
                  <label htmlFor="bb-search-radius" className="block text-xs font-semibold text-gray-600 mb-1">
                    Radius (km)
                  </label>
                  <select
                    id="bb-search-radius"
                    value={radiusKm}
                    onChange={(e) => setRadiusKm(e.target.value)}
                    className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-sm tabular-nums focus:outline-none focus:border-[#9F1239]"
                  >
                    {RADIUS_OPTIONS.map((km) => (
                      <option key={km} value={String(km)}>
                        Within {km} km
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {locationError && (
              <p className="text-xs text-amber-800 font-medium">{locationError}</p>
            )}
          </form>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <span>
            Inventory counts are reported directly by verified blood banks and are not guaranteed real-time stock. Please call ahead to confirm availability; hospital crossmatching is mandatory before transfusion.
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold text-gray-700 tabular-nums" data-testid="bb-search-count">
            {loading
              ? 'Searching verified blood banks...'
              : `${results.length} verified blood ${results.length === 1 ? 'bank' : 'banks'} found`}
          </p>
        </div>

        {error && (
          <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-900">
            {error}
          </div>
        )}

        {!loading && !error && results.length === 0 ? (
          <div className="bg-gray-50 border border-gray-200 rounded-2xl p-10 text-center space-y-3">
            <Building2 className="w-9 h-9 text-[#9F1239] mx-auto" />
            <h2 className="font-display text-lg font-bold text-gray-900">
              {hasActiveFilters
                ? 'No verified blood banks match these filters'
                : 'No verified blood banks listed yet'}
            </h2>
            <p className="text-sm text-gray-600 max-w-lg mx-auto">
              {hasActiveFilters
                ? 'Try widening your search radius, clearing the city or PIN code, or turning off "Available stock only".'
                : 'This directory only displays real, administrator-verified blood banks. Newly registered blood banks appear here once approved.'}
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-5 py-2 text-sm font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#FFF1F2] cursor-pointer"
                >
                  Clear Filters
                </button>
              )}
              <a
                href="/blood-bank/register"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/blood-bank/register');
                }}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337]"
              >
                Register a Blood Bank
              </a>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {results.map((bank) => (
              <article
                key={bank.id}
                data-testid={`bb-card-${bank.id}`}
                className="bg-white border border-gray-200 rounded-2xl p-6 shadow-xs flex flex-col justify-between gap-5"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Verified</span>
                      </span>
                      <h2 className="font-display text-xl font-bold text-gray-900">{bank.name}</h2>
                      <p className="text-xs sm:text-sm text-gray-600 flex items-start gap-1.5">
                        <MapPin className="w-4 h-4 text-[#9F1239] shrink-0 mt-0.5" />
                        <span>
                          {bank.address}, {bank.city}, {bank.state} {bank.pincode}
                        </span>
                      </p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 pt-0.5">
                        <a
                          href={sanitizeTelHref(bank.phone)}
                          className="inline-flex items-center gap-1 font-semibold text-gray-800 hover:text-[#9F1239] tabular-nums"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#9F1239]" />
                          <span>{bank.phone}</span>
                        </a>
                        {bank.distance_km !== null && (
                          <span className="font-semibold text-[#9F1239] tabular-nums">
                            {bank.distance_km} km away
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="font-display text-2xl font-bold text-[#9F1239] tabular-nums">
                        {bloodGroup && bank.matching_group_units !== null
                          ? bank.matching_group_units
                          : bank.total_available_units}
                      </p>
                      <p className="text-[11px] font-medium text-gray-500">
                        {bloodGroup ? `${bloodGroup} units` : 'total units'}
                      </p>
                    </div>
                  </div>

                  {/* Compact 8-group stock matrix */}
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
                    {bank.inventory.map((item) => {
                      const highlighted = bloodGroup === item.blood_group;
                      return (
                        <div
                          key={item.blood_group}
                          className={`border rounded-lg p-1.5 text-center ${
                            highlighted
                              ? 'border-[#9F1239] bg-[#FFF1F2]'
                              : item.effective_available_units > 0
                                ? 'border-gray-200 bg-white'
                                : 'border-gray-100 bg-gray-50'
                          }`}
                        >
                          <p className="text-[11px] font-bold text-[#9F1239]">{item.blood_group}</p>
                          <p className="text-sm font-bold text-gray-900 tabular-nums">
                            {item.effective_available_units}
                          </p>
                          <p
                            className={`text-[10px] leading-tight truncate ${
                              item.display_state === 'expired'
                                ? 'text-red-700 font-semibold'
                                : item.display_state === 'unavailable' ||
                                    item.display_state === 'temporarily_unavailable'
                                  ? 'text-amber-800'
                                  : 'text-gray-500'
                            }`}
                            title={formatInventoryStatusLabel(item.display_state)}
                          >
                            {item.display_state === 'expired'
                              ? 'Exp.'
                              : item.display_state === 'temporarily_unavailable'
                                ? 'Temp.'
                                : item.display_state === 'unavailable'
                                  ? 'Unavail.'
                                  : item.display_state === 'low_stock'
                                    ? 'Low'
                                    : item.display_state === 'unconfirmed'
                                      ? 'Unconf.'
                                      : 'units'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs flex items-center gap-1.5">
                    {bank.freshness.isOutdated ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                    ) : (
                      <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    )}
                    <span
                      className={
                        bank.freshness.isOutdated
                          ? 'text-amber-800 font-semibold'
                          : 'text-gray-600'
                      }
                      title={
                        bank.last_inventory_update
                          ? formatDateTimeShort(bank.last_inventory_update)
                          : undefined
                      }
                    >
                      {bank.freshness.label}
                      {bank.last_inventory_update && (
                        <span className="text-gray-500 font-normal tabular-nums">
                          {' '}
                          · {formatDateTimeShort(bank.last_inventory_update)}
                        </span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    {bloodGroup && (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${getInventoryStateBadgeClasses(
                          bank.inventory.find((i) => i.blood_group === bloodGroup)?.display_state ??
                            'out_of_stock'
                        )}`}
                      >
                        {formatInventoryStatusLabel(
                          bank.inventory.find((i) => i.blood_group === bloodGroup)?.display_state ??
                            'out_of_stock'
                        )}
                      </span>
                    )}
                    <a
                      href={`/blood-banks/${bank.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        onNavigate(`/blood-banks/${bank.id}`);
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#9F1239] rounded-full hover:bg-[#881337] transition-colors whitespace-nowrap"
                    >
                      View Details
                    </a>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
