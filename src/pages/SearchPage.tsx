import { useEffect, useState } from 'react';
import { Search, UserCheck } from 'lucide-react';
import { BLOOD_GROUPS } from '../lib/bloodRules';

interface DonorSearchResult {
  id: number;
  name: string;
  blood_group: string;
  city: string;
  availability: 'Available' | 'Unavailable';
}

interface SearchPageProps {
  queryString: string;
  onNavigate: (to: string) => void;
}

export function SearchPage({ queryString, onNavigate }: SearchPageProps) {
  const initialParams = new URLSearchParams(queryString);
  const [bloodGroup, setBloodGroup] = useState(initialParams.get('blood_group') ?? '');
  const [city, setCity] = useState(initialParams.get('city') ?? '');
  const [results, setResults] = useState<DonorSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDonors = async (bg: string, c: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (bg) params.set('blood_group', bg);
      if (c.trim()) params.set('city', c.trim());
      const res = await fetch(`/api/donors?${params.toString()}`);
      if (!res.ok) throw new Error('Unable to load donor directory.');
      const data = (await res.json()) as { results: DonorSearchResult[] };
      setResults(data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load donors.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const p = new URLSearchParams(queryString);
    const bg = p.get('blood_group') ?? '';
    const c = p.get('city') ?? '';
    setBloodGroup(bg);
    setCity(c);
    void fetchDonors(bg, c);
  }, [queryString]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (bloodGroup) params.set('blood_group', bloodGroup);
    if (city.trim()) params.set('city', city.trim());
    const qs = params.toString();
    onNavigate(qs ? `/search?${qs}` : '/search');
  };

  const handleReset = () => {
    setBloodGroup('');
    setCity('');
    onNavigate('/search');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="bg-white border border-rose-100 rounded-2xl p-6 sm:p-8 shadow-xs">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-gray-900">
          Search Blood Donors
        </h1>
        <p className="mt-2 text-sm text-gray-600">
          Filter the database registry below to find matching voluntary blood donors by blood group and city.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-4">
            <label htmlFor="search-blood-group" className="block text-sm font-semibold text-gray-800 mb-1.5">
              Blood Group
            </label>
            <select
              id="search-blood-group"
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-900 focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            >
              <option value="">-- All Blood Groups --</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-5">
            <label htmlFor="search-city" className="block text-sm font-semibold text-gray-800 mb-1.5">
              City Name
            </label>
            <input
              id="search-city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g., Bengaluru"
              className="w-full px-3.5 py-2.5 bg-white border border-gray-300 rounded-lg text-sm text-gray-900 focus:outline-none focus:border-[#9F1239] focus:ring-2 focus:ring-rose-200"
            />
          </div>

          <div className="md:col-span-3 flex gap-2">
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#9F1239] rounded-lg hover:bg-[#881337] transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4" />
              <span>Search</span>
            </button>
            {(bloodGroup || city) && (
              <button
                type="button"
                onClick={handleReset}
                className="px-4 py-2.5 text-sm font-medium text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200 transition-colors cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
          <h2 className="font-display text-xl font-bold text-gray-900">
            Registered Matching Donors
          </h2>
          {!loading && !error && (
            <span className="text-sm text-gray-500 tabular-nums">
              {results.length} {results.length === 1 ? 'donor' : 'donors'} found
            </span>
          )}
        </div>

        {loading ? (
          <p className="py-8 text-sm text-gray-500 text-center">Loading registered donors...</p>
        ) : error ? (
          <p className="py-6 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4">{error}</p>
        ) : results.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-gray-600 text-sm">
              No matching records found. Refine your blood group or city filter and search again.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-200 bg-[#FFF1F2]/60 text-xs font-semibold text-gray-700">
                  <th className="py-3.5 px-4 rounded-tl-lg">Donor Name</th>
                  <th className="py-3.5 px-4">Blood Group</th>
                  <th className="py-3.5 px-4">City</th>
                  <th className="py-3.5 px-4">Availability</th>
                  <th className="py-3.5 px-4 rounded-tr-lg text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {results.map((donor) => (
                  <tr key={donor.id} className="hover:bg-rose-50/40 transition-colors">
                    <td className="py-4 px-4 font-medium text-gray-900">{donor.name}</td>
                    <td className="py-4 px-4">
                      <span className="font-display font-bold text-[#9F1239]">{donor.blood_group}</span>
                    </td>
                    <td className="py-4 px-4 text-gray-700">{donor.city}</td>
                    <td className="py-4 px-4">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-md ${
                          donor.availability === 'Available'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-50 text-rose-800 border border-rose-200'
                        }`}
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>{donor.availability}</span>
                      </span>
                    </td>
                    <td className="py-4 px-4 text-right">
                      <a
                        href={`/donor/${donor.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigate(`/donor/${donor.id}`);
                        }}
                        className="inline-flex items-center justify-center px-4 py-1.5 text-xs font-semibold text-[#9F1239] border border-[#9F1239] rounded-full hover:bg-[#9F1239] hover:text-white transition-colors whitespace-nowrap"
                      >
                        View Details
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
